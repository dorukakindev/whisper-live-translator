"""Çeviri işleri: iki çalışan, sınırlı bekleme ve kullanıcı düzeltmesi önceliği."""
from collections import deque
from concurrent.futures import Future
import threading


class TranslationQueueFull(RuntimeError):
    """Bekleyen korumalı işler çıkarılmadan yeni iş alınamıyor."""


class BoundedTranslationExecutor:
    def __init__(self, max_workers=2, max_pending=8):
        if max_workers < 1 or max_pending < 1:
            raise ValueError('Çalışan ve bekleyen kapasitesi pozitif olmalı')
        self._max_workers = max_workers
        self._max_pending = max_pending
        self._pending = deque()
        self._condition = threading.Condition()
        self._threads = []
        self._active = 0
        self._shutdown = False

    def submit(self, fn, *args):
        # Doğrudan çağıran mevcut araç/testlerin Future sözleşmesi korunur.
        return self.submit_bounded(fn, *args, user_initiated=True)[0]

    def submit_bounded(self, fn, *args, user_initiated=False):
        discarded = []
        with self._condition:
            if self._shutdown:
                raise RuntimeError('Çeviri kuyruğu kapatıldı')
            if len(self._pending) >= self._max_pending:
                index = next((i for i, job in enumerate(self._pending) if not job[3]), None)
                if index is None:
                    raise TranslationQueueFull('Çeviri kuyruğu dolu; yeniden deneyin')
                discarded.append(self._pending[index])
                del self._pending[index]
            future = Future()
            self._pending.append((future, fn, args, user_initiated))
            if not self._threads:
                for index in range(self._max_workers):
                    worker = threading.Thread(target=self._worker, name=f'translation-{index}', daemon=True)
                    self._threads.append(worker)
                    worker.start()
            self._condition.notify_all()
        # Future callback'leri kuyruk kilidi altında çalıştırılmaz.
        for job in discarded:
            job[0].cancel()
        return future, [job[2] for job in discarded]

    def _worker(self):
        while True:
            with self._condition:
                while not self._pending and not self._shutdown:
                    self._condition.wait()
                if not self._pending:
                    return
                index = next((i for i, job in enumerate(self._pending) if job[3]), 0)
                future, fn, args, protected = self._pending[index]
                del self._pending[index]
                self._active += 1
            try:
                if future.set_running_or_notify_cancel():
                    try:
                        result = fn(*args)
                    except BaseException as exc:
                        future.set_exception(exc)
                    else:
                        future.set_result(result)
            finally:
                # Boşta bekleyen worker son isteğin metin/anahtar snapshot'ını tutmasın.
                future = fn = args = None
                with self._condition:
                    self._active -= 1
                    self._condition.notify_all()

    def discard_pending(self, include_user=False):
        with self._condition:
            discarded = [job for job in self._pending if include_user or not job[3]]
            self._pending = deque(job for job in self._pending if not (include_user or not job[3]))
        for job in discarded:
            job[0].cancel()
        return [job[2] for job in discarded]

    def snapshot(self):
        with self._condition:
            return dict(active=self._active, pending=len(self._pending),
                        capacity=self._max_pending, workers=self._max_workers)

    def shutdown(self, wait=True, cancel_futures=False):
        with self._condition:
            self._shutdown = True
            discarded = list(self._pending) if cancel_futures else []
            if cancel_futures:
                self._pending.clear()
            self._condition.notify_all()
        for job in discarded:
            job[0].cancel()
        if wait:
            for worker in self._threads:
                if worker is not threading.current_thread():
                    worker.join()
