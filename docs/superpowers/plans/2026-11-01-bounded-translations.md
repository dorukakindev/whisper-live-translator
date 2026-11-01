# Sınırlı çeviri kuyruğu tasarımı ve uygulama planı

Kullanıcı sınırsız executor büyümesini güvenle gidermeyi ve yerel testlerden sonra main yayınını istedi; önceki konuşmalarda uygulama kararlarını asistana bıraktı. Başlangıç `795571dd0466da55854f2a43f05b07ad1ca959fb`.

Karar: ThreadPoolExecutor'ın özel kuyruğunu değiştirmek veya yalnız Future.cancel kullanmak yerine Condition/deque ve iki worker'lı bağımsız küçük scheduler. İptal edilmiş executor WorkItem'ları hâlâ snapshot tutabileceğinden bu iki yaklaşım gerçek bellek sınırını kanıtlamaz. En fazla8bekleyen+2çalışan iş; üretici beklemez. Kuyruk doluysa en eski canlı iş çıkarılır, düzeltme işleri korunur/önceliklenir. Tümü düzeltmeyse canlı iş skipped; yeni düzeltme metin değişmeden503. Durdurma/watchdog bekleyen canlı işleri, clear tüm bekleyenleri kaldırır. Aktif HTTP zorla iptal edilmez; mevcut session/revision guard'ları korunur.

1. Scheduler testleri RED→GREEN:10.000başvuru, korumalı kapasite, öncelik, discard, shutdown/Future sözleşmesi.
2. Lifecycle kilidi altındaki tek submit helper ile eski canlı kaydın skipped olayı; düzeltme kabulünü metin commit'inden önce yap; kapasite yetersizse kayıt aynen kalsın.
3. Stop/watchdog/clear temizliği ve stats active/pending/capacity; portable allowlist'e modül.
4. Gerçek scheduler ile admission/route/clear testleri; ilgili concurrency/correction/translation/capture, Windows Electron, kaynak+portable HTTP/build/scans. Bağımsız iki eksenli inceleme ve bulguların tekrar testleri.
5. Kod commit'i ve PR; normal kesin-HEAD merge; main fast-forward; tarihli devir/indeks/araştırma belgeleri ayrı commit ve push; gerçek SHA eşitliği.

Araştırma: WhisperLive sınırlı queue/Full davranışı ve CPython concurrent.futures iptal/WorkItem sözleşmesi resmi kaynakları. Hiçbir runtime paketi veya upstream kaynak dosyası kopyalanmaz. Kullanıcı düzeltmesi ve canlı güncellik bu yerel tasarımın ayrı öncelikleridir.

Tamamlandı: 7 scheduler ve 6 admission testi, 133 ilgili backend testi/544 alt test, 180sn soak ve final30sn tekrar, 40 Windows Electron senaryosu, kaynak+portable HTTP/build/scans geçti. 10.000 başvuruda8bekleyen sınırı ve weakref ile atılan payload'ların serbest bırakılması doğrulandı. İki bağımsız incelemede açık P1/P2 yok. Kod `a8f611aa3e225a5da9ec8e0c04e665555b1f2666`; PR #81 normal merge `2fa727febcb56b829f785158ac1588071906572f`; yerel main fast-forward eşitlendi. Yayın kanıtı tarihli devir notunda.
