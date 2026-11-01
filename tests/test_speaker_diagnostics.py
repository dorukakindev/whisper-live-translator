"""Konusmaci hazirligi ve mahremiyeti koruyan olcum sozlesmesi."""
import json
import test_discord_diarization as boundary

output = boundary.output


class SpeakerDiagnosticsTests(boundary.DiscordDiarizationTests):
    def test_status_uses_actual_pipeline_and_contains_no_identity(self):
        self.d.hf_token = 'synthetic-secret'
        self.assertEqual(self.d.diagnostics_snapshot()['status'], 'error')
        self.d.pipeline = object()
        self.assertEqual(self.d.diagnostics_snapshot()['status'], 'ready')
        snapshot = json.dumps(self.d.diagnostics_snapshot())
        self.assertNotIn('synthetic-secret', snapshot)
        self.assertNotIn('speaker_names', snapshot)

    def test_missing_token_is_visible_after_failed_enable(self):
        self.d.is_ready = False
        self.assertFalse(self.d.ensure_ready())
        self.d.enabled = False
        self.assertEqual(self.d.diagnostics_snapshot()['status'], 'missing_token')

    def test_inference_metrics_include_unknown_and_reset(self):
        self.identify(output(), output(vectors=((0., 0., 0.),)))
        metrics = self.d.diagnostics_snapshot()['inference']
        self.assertEqual(metrics['completed'], 2)
        self.assertEqual(metrics['unknown'], 1)
        self.assertGreaterEqual(metrics['total_ms'], 0)
        self.d.reset()
        self.assertEqual(self.d.diagnostics_snapshot()['inference']['completed'], 0)

    def test_failure_records_only_sanitized_metrics(self):
        def fail(payload):
            raise RuntimeError('synthetic-secret transcript audio')
        self.d.pipeline = fail
        self.d.identify_speaker(self.audio)
        snapshot = self.d.diagnostics_snapshot()
        self.assertEqual(snapshot['inference']['failed'], 1)
        self.assertEqual(snapshot['inference']['completed'], 0)
        self.assertNotIn('synthetic-secret', json.dumps(snapshot))

    def test_late_inference_cannot_repopulate_reset_metrics(self):
        def reset_during_inference(payload):
            self.d.reset()
            return output()
        self.d.pipeline = reset_during_inference
        self.d.identify_speaker(self.audio)
        self.assertEqual(self.d.diagnostics_snapshot()['inference']['completed'], 0)
        self.assertIsNone(self.d.diagnostics_snapshot()['inference']['last_ms'])

    def test_failure_reason_is_allowlisted_and_handles_chained_access_error(self):
        gated = type('GatedRepoError', (Exception,), {})('synthetic-secret')
        wrapped = RuntimeError('private-url')
        wrapped.__cause__ = gated
        self.assertEqual(self.d._setup_failure_reason(wrapped), 'model_access_denied')
        self.assertEqual(self.d._setup_failure_reason(RuntimeError('secret')), 'model_load_failed')

    def test_loading_snapshot_does_not_wait_for_model_setup_lock(self):
        self.d._set_readiness('loading')
        self.assertEqual(self.d.diagnostics_snapshot()['status'], 'loading')
