"""Kalite raporunun yanlış atamayı belirsizlikten ayrı sayması."""
import unittest

from scripts.speaker_benchmark import evaluate, score_assignments


class SpeakerBenchmarkTests(unittest.TestCase):
    def test_wrong_fragmented_and_unknown_are_independent(self):
        rows = [('a', 'x'), ('b', 'y'), ('a', 'y'), ('a', 'z'), ('b', None)]
        report = score_assignments(rows)
        self.assertEqual(report['wrong_assignments'], 1)
        self.assertEqual(report['fragmentations'], 1)
        self.assertEqual(report['unknown'], 1)
        self.assertEqual(report['correct'], 2)

    def test_unknown_does_not_enroll_an_identity(self):
        report = score_assignments([('a', None), ('a', 'x'), ('a', 'x')])
        self.assertEqual(report['correct'], 2)
        self.assertEqual(report['fragmentations'], 0)

    def test_overlap_expected_unknown_is_not_an_identity(self):
        report = score_assignments([(None, None), (None, 'x'), ('a', 'x')])
        self.assertEqual(report['false_known'], 1)
        self.assertEqual(report['correct_rejections'], 1)
        self.assertEqual(report['correct'], 1)

    def test_interleaved_local_labels_and_short_speech(self):
        rows = [dict(expected='a', embedding=[1, 0], clean_seconds=2),
                dict(expected='b', embedding=[0, 1], clean_seconds=2),
                dict(expected='a', embedding=[1, 0], clean_seconds=.5),
                dict(expected='a', embedding=[1, 0], clean_seconds=2)]
        report = evaluate(rows)
        self.assertEqual(report['correct'], 3)
        self.assertEqual(report['unknown'], 1)
        self.assertEqual(report['identities'], 2)

    def test_long_call_keeps_ids_and_bounded_memory(self):
        rows = [dict(expected=str(i % 5), embedding=[int(j == i % 5) for j in range(5)],
                     clean_seconds=2) for i in range(10000)]
        report = evaluate(rows)
        self.assertEqual(report['correct'], 10000)
        self.assertEqual(report['identities'], 5)
        self.assertEqual(report['wrong_assignments'], 0)

    def test_bad_reference_is_rejected(self):
        with self.assertRaises(ValueError):
            score_assignments([('', 'x')])


if __name__ == '__main__':
    unittest.main()
