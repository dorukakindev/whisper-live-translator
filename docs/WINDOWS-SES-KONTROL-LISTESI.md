# Windows ses yolu kontrol listesi (gerçek donanım)

Otomatik testler ses aygıtını, WASAPI'yi ve GPU'yu taklit eder. Aşağıdaki adımlar
yalnız gerçek Windows makinesinde elle doğrulanabilir. Yapılmayan adım
"Denenmedi" kalır; geçti sayılmaz. Sonuçları tarihli devir notuna yazın ve
transkript metni, anahtar veya kişi adı eklemeyin.

**Ortam:** Windows sürümü · Python · CPU · GPU ve sürücü · ses aygıtları ·
uygulama commit'i. Uygulamayı kök `başlat.bat` ile açın.

| # | Adım | Beklenen | Sonuç |
|---|---|---|---|
| 1 | Sistem sesi (loopback) yakalama, 2 dakika konuşmalı video | Cümleler gelir, takılma uyarısı çıkmaz | Denenmedi |
| 2 | Mikrofon dikte modu | Kayıtlar "Ben" olarak gelir | Denenmedi |
| 3 | Alt bas-konuş (sistem yakalaması açık ve kapalı) | Taslak gelir, "Söyledim" denmeden özete girmez | Denenmedi |
| 4 | Yakalama sürerken USB mikrofonu/kulaklığı çıkarma | Bağlantı koptu uyarısı; yeniden takınca Başlat çalışır | Denenmedi |
| 5 | Yakalama sürerken Bluetooth kulaklığı kapatma | 4 ile aynı | Denenmedi |
| 6 | Durdur, varsayılan aygıtı değiştir, Başlat | Yeni aygıt listelenir ve yakalanır | Denenmedi |
| 7 | Yakalama açıkken uyku ve uyanma | Uygulama donmaz; durum doğru görünür | Denenmedi |
| 8 | "CPU kullan" ile model yükleme ve 5 dakika yakalama | "Model ısıtılıyor" sonra gösterge kapanır | Denenmedi |
| 9 | GPU (CUDA) ile aynı adım | Yükleme yanıtında GPU görünür | Denenmedi |
| 10 | 20 kez art arda Başlat/Durdur | Her seferinde başlar; eski oturum kaydı sızmaz | Denenmedi |
| 11 | 60 dakika kesintisiz yakalama; başta ve sonda Görev Yöneticisi'nden bellek ve handle sayısı | Sürekli artış yok; değerleri yazın | Denenmedi |
| 12 | Tepsi → Settings (pencere gizliyken ve açıkken) | Pencere gelir ve ayar paneli açıktır | Denenmedi |
| 13 | Mini overlay: aç, kilitle, yazı boyutu, kapat | Düğmelerin hepsi çalışır | Denenmedi |

**Ölçüm:** 11. adımın sonunda `/api/stats` yanıtındaki `latency.state_write` ve
`latency.lifecycle_wait` değerlerini yazın (ms). 250 ms üzerindeki işlemler
günlükte "Yavas islem" uyarısı bırakır. Yazımı yaşam döngüsü kilidi dışına
taşıma kararı bu ölçümlere göre verilir.
