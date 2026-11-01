# Discord görüşmesinde kalıcı konuşmacı kimlikleri

Kullanıcı farklı kişilerin ayrılmasını, kimliklerin görüşme boyunca korunmasını, test ve güvenli main entegrasyonunu istedi. Windows WASAPI karışık sesi sağlar; Discord kullanıcı kimliğine erişim yoktur. Uygulama kararları mevcut sistem ve kullanıcının özerk ilerleme talebi doğrultusunda alınır.

Yerel SPEAKER_00 etiketini global kimlik yapmak farklı kişileri birleştirir. Tüm görüşmeyi yeniden ayrıştırmak bellek ve gecikmeyi büyütür. Seçilen yaklaşım mevcut pyannote klibinin embedding'lerini süre/güven kontrollü RAM belleğinde eşleştirmektir. Vektörler diske yazılmaz; açık konuşmacı sıfırlaması/süreç kapanışı belleği kaldırır. Yakalamayı durdurup sürdürmek kimlikleri korur. Tarihsel isimler yeni seslere otomatik bağlanmaz.

1. `speaker_identity.py`: normalize kosinüs, minimum temiz konuşma, belirsizlik aralığı, klip içinde bire bir atama, sınırlı kapasite, kimlikleri yeniden kullanmayan reset. Önce başarısız regresyonlar; yeniden gelen kişi/etiket sırası/değişik ses/çakışma senaryoları.
2. `buyedektir.py`: pyannote 3 tuple/4 DiarizeOutput embedding uyumu, çoklu konuşmacı segmentleri, mevcut bağımsız executor, reset/oturum/sürüm guard'ları, kalıcı geçmiş. Eksik vektörde yerel etiketi kimlik diye kullanma.
3. Kelime zamanlarını yalnız kesin tek konuşmacı örtüşmesinde kişiye bağla; belirsizliği koru, kelime kaybetme. Arayüz konuşmacı satırlarını gösterir; kopyalama/AI/düzeltme tam metni kullanır. Yeniden adlandırma ve geri yükleme aynı kimlikleri kullanır.
4. İlgili Python/Node/Electron regresyonları; sentetik sesle erişilebilir gerçek embedding modeli denemesi. Token/özel kayıt kullanma, gerçek Discord kalite garantisi verme.
5. Sabit diff için iki bağımsız review; kaynak taraması; kod commit'i/PR/Windows dahil CI. Açık kullanıcı yetkisiyle aynı HEAD'i main'e merge et, yereli fast-forward eşitle; ayrı devir/indeks belge commit'i ve push SHA doğrulaması.

Benzer ses, çok kısa ünlem, üst üste konuşma veya müzik belirsiz kalabilir. Aynı anda konuşan sesleri fiziksel ayırma veya kayıp kelime üretme yapılmaz. Model kalitesine bağlı kimlikler için sentetik test gerçek Discord benchmark'ı sayılmaz. Portable exe ayrıca üretilmelidir.
