"""Bloklanan sağlayıcı altında gerçek ve sınırlı bekleme kapasitesi."""
import threading
import gc
import weakref
import unittest
from translation_scheduler import BoundedTranslationExecutor, TranslationQueueFull


class SchedulerTests(unittest.TestCase):
    def setUp(self):
        self.pool = BoundedTranslationExecutor(max_workers=2, max_pending=8)
        self.release = threading.Event()
        self.addCleanup(self.pool.shutdown, wait=True, cancel_futures=True)
        self.addCleanup(self.release.set)
        barrier = threading.Barrier(3)
        def block():
            barrier.wait(3)
            self.release.wait(5)
        self.pool.submit(block)
        self.pool.submit(block)
        barrier.wait(3)

    def test_ten_thousand_submissions_keep_only_eight_pending(self):
        first = None
        for number in range(10000):
            future, dropped = self.pool.submit_bounded(lambda value: value, number)
            if first is None:
                first = future
            self.assertLessEqual(self.pool.snapshot()['pending'], 8)
        self.assertTrue(first.cancelled())
        self.assertFalse(future.done())
        self.assertEqual(self.pool.snapshot()['active'], 2)
        self.release.set()
        self.assertEqual(future.result(3), 9999)

    def test_protected_work_is_prioritized_and_never_evicted(self):
        # Tek worker'da seçim sırası, işletim sisteminin iki thread'i
        # çalıştırma sırasından bağımsız olarak gözlenir.
        pool = BoundedTranslationExecutor(max_workers=1, max_pending=8)
        entered, release = threading.Event(), threading.Event()
        self.addCleanup(pool.shutdown, wait=True, cancel_futures=True)
        self.addCleanup(release.set)
        pool.submit(lambda: (entered.set(), release.wait(5)))
        self.assertTrue(entered.wait(2))
        order = []
        for n in range(8):
            pool.submit_bounded(lambda n: order.append(n), n)
        protected, dropped = pool.submit_bounded(lambda: order.append('user'), user_initiated=True)
        self.assertEqual(len(dropped), 1)
        release.set()
        protected.result(3)
        pool.shutdown(wait=True)
        self.assertEqual(order[0], 'user')
        self.assertNotIn(0, order)

    def test_full_protected_queue_rejects_without_mutation(self):
        futures = [self.pool.submit_bounded(lambda: None, user_initiated=True)[0] for _ in range(8)]
        for protected in (False, True):
            with self.assertRaises(TranslationQueueFull):
                self.pool.submit_bounded(lambda: None, user_initiated=protected)
        self.assertEqual(self.pool.snapshot()['pending'], 8)
        self.assertTrue(all(not f.cancelled() for f in futures))

    def test_discard_live_preserves_user_then_clear_removes_all(self):
        live, _ = self.pool.submit_bounded(lambda: None)
        user, _ = self.pool.submit_bounded(lambda: None, user_initiated=True)
        self.pool.discard_pending()
        self.assertTrue(live.cancelled())
        self.assertFalse(user.cancelled())
        self.pool.discard_pending(include_user=True)
        self.assertTrue(user.cancelled())
        self.assertEqual(self.pool.snapshot()['pending'], 0)

    def test_shutdown_rejects_new_work(self):
        self.pool.shutdown(wait=False, cancel_futures=True)
        with self.assertRaises(RuntimeError):
            self.pool.submit(lambda: None)

    def test_evicted_payloads_are_not_retained_in_a_hidden_queue(self):
        class Payload:
            pass
        payloads = weakref.WeakSet()
        for _ in range(1000):
            value = Payload()
            payloads.add(value)
            future, dropped = self.pool.submit_bounded(lambda item: None, value)
        del dropped, value
        gc.collect()
        self.assertEqual(len(payloads), 8)
        self.pool.discard_pending(include_user=True)
        gc.collect()
        self.assertEqual(len(payloads), 0)

    def test_job_exception_does_not_kill_worker_or_future_contract(self):
        self.release.set()
        def fail():
            raise ValueError('synthetic failure')
        future = self.pool.submit(fail)
        with self.assertRaisesRegex(ValueError, 'synthetic failure'):
            future.result(3)
        self.assertEqual(self.pool.submit(lambda: 42).result(3), 42)


if __name__ == '__main__':
    unittest.main()
