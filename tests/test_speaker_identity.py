"""Klip etiketinden bağımsız, geçici konuşmacı belleği sözleşmesi."""
import copy
import os
from pathlib import Path
import tempfile
import unittest

import numpy as np

from speaker_identity import SessionSpeakerTracker, SpeakerIdentification, align_words


class SessionSpeakerTrackerTests(unittest.TestCase):
    def setUp(self):
        self.tracker = SessionSpeakerTracker()

    def match(self, **vectors):
        return self.tracker.match(vectors, dict.fromkeys(vectors, 2.0))

    def test_local_labels_swapping_keep_voice_identity(self):
        first = self.match(SPEAKER_00=[1, 0, 0], SPEAKER_01=[0, 1, 0])
        second = self.match(SPEAKER_00=[0, 2, 0], SPEAKER_01=[4, 0, 0])
        self.assertEqual(second['SPEAKER_00'], first['SPEAKER_01'])
        self.assertEqual(second['SPEAKER_01'], first['SPEAKER_00'])
        self.assertNotEqual(first['SPEAKER_00'], first['SPEAKER_01'])

    def test_alternating_three_single_label_clips_and_late_return(self):
        ids = [self.match(SPEAKER_00=vector)['SPEAKER_00']
               for vector in np.eye(20)]
        self.assertEqual(len(set(ids)), 20)
        for index in (2, 0, 1, 0, 2, 1):
            self.assertEqual(self.match(SPEAKER_00=np.eye(20)[index])['SPEAKER_00'], ids[index])

    def test_invalid_embeddings_and_short_speech_create_no_identity(self):
        bad = {'zero': [0, 0], 'nan': [float('nan'), 1],
               'inf': [float('inf'), 1], 'matrix': [[1, 0]],
               'empty': [], 'short': [1, 0], 'bad_duration': [0, 1]}
        durations = dict.fromkeys(bad, 2.0)
        durations.update(short=0.99, bad_duration=float('nan'))
        self.assertEqual(self.tracker.match(bad, durations), dict.fromkeys(bad))
        self.assertIsNotNone(self.match(good=[1, 0])['good'])

    def test_dimension_mismatch_is_unknown_without_resetting_memory(self):
        original = self.match(a=[1, 0])['a']
        self.assertIsNone(self.match(a=[1, 0, 0])['a'])
        self.assertEqual(self.match(a=[1, 0])['a'], original)

    def test_uncertain_similarity_does_not_proliferate_speakers(self):
        original = self.match(a=[1, 0])['a']
        for _ in range(10):
            self.assertIsNone(self.match(a=[0.6, 0.8])['a'])
        self.assertEqual(self.match(a=[1, 0])['a'], original)
        self.assertNotEqual(self.match(a=[0, 1])['a'], original)

    def test_close_centroids_leave_ambiguous_voice_unknown(self):
        first = self.match(a=[1, 0, 0], b=[0, 1, 0])
        self.assertTrue(all(first.values()))
        for _ in range(5):
            self.assertIsNone(self.match(a=[1, 1, 0])['a'])
        self.assertEqual(self.match(a=[1, 0, 0])['a'], first['a'])

    def test_one_to_one_assignment_never_reuses_identity_in_clip(self):
        original = self.match(a=[1, 0, 0])['a']
        result = self.match(a=[1, 0, 0], b=[0.8, 0.6, 0])
        self.assertEqual(result['a'], original)
        self.assertIsNone(result['b'])
        tied = self.match(a=[1, 0, 0], b=[1, 0, 0])
        self.assertEqual(tied, {'a': None, 'b': None})

    def test_new_near_duplicate_local_labels_do_not_create_extra_identity(self):
        result = self.match(a=[1, 0], b=[1, 0])
        self.assertEqual(sum(value is not None for value in result.values()), 1)

    def test_capacity_unknown_does_not_force_merge_or_evict(self):
        self.tracker = SessionSpeakerTracker(max_speakers=2)
        first = self.match(a=[1, 0, 0], b=[0, 1, 0])
        self.assertIsNone(self.match(c=[0, 0, 1])['c'])
        self.assertEqual(self.match(a=[1, 0, 0])['a'], first['a'])

    def test_reset_and_new_tracker_never_reuse_identifiers(self):
        first = self.match(a=[1, 0])['a']
        self.tracker.reset()
        second = self.match(a=[1, 0, 0])['a']
        third = SessionSpeakerTracker().match({'a': [1, 0]}, {'a': 2})['a']
        self.assertEqual(len({first, second, third}), 3)

    def test_matching_has_no_disk_persistence(self):
        previous = Path.cwd()
        with tempfile.TemporaryDirectory() as directory:
            try:
                os.chdir(directory)
                self.match(a=[1, 0])
                self.tracker.reset()
                self.assertEqual(list(Path(directory).iterdir()), [])
            finally:
                os.chdir(previous)

    def test_bounded_updates_cannot_replace_established_voice(self):
        self.tracker = SessionSpeakerTracker(max_speakers=1)
        original = self.match(a=[1, 0])['a']
        self.assertEqual(self.tracker.match({'a': [0.8, 0.6]}, {'a': 100000})['a'], original)
        self.assertEqual(self.match(a=[1, 0])['a'], original)
        self.assertIsNone(self.match(a=[0, 1])['a'])

    def test_invalid_thresholds_fail_early(self):
        for arguments in ({'match_threshold': 0.3, 'new_threshold': 0.5},
                          {'min_margin': -1}, {'min_duration': 0}, {'max_speakers': 0}):
            with self.subTest(arguments=arguments), self.assertRaises(ValueError):
                SessionSpeakerTracker(**arguments)


class WordAlignmentTests(unittest.TestCase):
    def test_identification_still_unpacks_as_id_and_name(self):
        result = SpeakerIdentification('id', 'Ad', [{'start': 0}], 4)
        self.assertEqual(tuple(result), ('id', 'Ad'))
        self.assertEqual(result.generation, 4)

    def test_words_assign_merge_and_preserve_text_and_input(self):
        words = [{'start': 0, 'end': 0.4, 'text': ' Merhaba'},
                 {'start': 0.4, 'end': 0.8, 'text': ' dünya'},
                 {'start': 1.1, 'end': 1.5, 'text': '!'}]
        turns = [{'start': 0, 'end': 1, 'speaker_id': 'a', 'speaker_name': 'Ali'},
                 {'start': 1, 'end': 2, 'speaker_id': 'b', 'speaker_name': 'Bora'}]
        originals = copy.deepcopy((words, turns))
        blocks = align_words(words, turns)
        self.assertEqual([block['text'] for block in blocks], [' Merhaba dünya', '!'])
        self.assertEqual([block['speaker_id'] for block in blocks], ['a', 'b'])
        self.assertEqual((words, turns), originals)

    def test_overlap_tie_and_missing_turns_remain_unknown(self):
        words = [{'start': 0, 'end': 1, 'text': 'a'},
                 {'start': 2, 'end': 3, 'text': 'b'},
                 {'start': 4, 'end': 5, 'text': 'c'}]
        turns = [{'start': 0, 'end': 1, 'speaker_id': 'a', 'speaker_name': 'A'},
                 {'start': 0.8, 'end': 1, 'speaker_id': 'b', 'speaker_name': 'B'},
                 {'start': 2, 'end': 2.5, 'speaker_id': 'a', 'speaker_name': 'A'},
                 {'start': 2.5, 'end': 3, 'speaker_id': 'b', 'speaker_name': 'B'}]
        self.assertEqual(align_words(words, turns), [
            {'start': 0, 'end': 5, 'text': 'abc', 'speaker_id': None, 'speaker_name': None}])

    def test_sequential_boundary_uses_clear_largest_overlap(self):
        words = [{'start': 0, 'end': 1, 'text': 'ses'}]
        turns = [{'start': 0, 'end': 0.8, 'speaker_id': 'a', 'speaker_name': 'A'},
                 {'start': 0.8, 'end': 1, 'speaker_id': 'b', 'speaker_name': 'B'}]
        self.assertEqual(align_words(words, turns)[0]['speaker_id'], 'a')

    def test_empty_and_invalid_word_times_preserve_every_word(self):
        self.assertEqual(align_words([], []), [])
        words = [{'start': None, 'end': 1, 'text': 'bir'},
                 {'start': 2, 'end': 2, 'text': ' iki'}]
        result = align_words(words, [])
        self.assertEqual(''.join(block['text'] for block in result), 'bir iki')
        self.assertTrue(all(block['speaker_id'] is None for block in result))


if __name__ == '__main__':
    unittest.main()
