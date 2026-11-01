# Discord kalite ve kullanılabilirlik çalışması

Kaynak: kullanıcı öneri listesindeki yapılabilir işlerin tamamını, test ederek GitHub/yerel main'e alma talebi. Başlangıç: 69f004f8da95f2197928d493311dcb624bf7b2bc.

## Bağlayıcı sınırlar

- Gerçek özel kayıt, profil veya anahtar kullanılmaz. Resmî açık lisanslı veri ve anonim model erişimi kullanılır.
- Sentetik/codec benzetimi gerçek Discord veya tam gated segmentasyon başarısı sayılmaz.
- Kimlik eşikleri bağımsız yeterli kalite kanıtı olmadan değiştirilmez.
- Türkçe yorumlar, Windows yolları ve backend LF korunur; ilgili testler ve Windows CI beklenir.
- Kullanıcı GitHub ve main entegrasyonunu yetkilendirdi. Force/admin merge yok.

## İş sırası

1. Çevrimdışı tekrar üretilebilir benchmark: yanlış atama, parçalanma, belirsizlik ayrı metrikler; uzun sıra ve kısa konuşma regresyonları.
2. Model durumları ve güvenli tanılama: kapalı/erişim/yükleme/hazır/hata ayrımı; süre, atlama ve belirsizlik metrikleri; ses/metin/anahtar içermez.
3. Açık lisanslı çok kişili insan sesi deneyi; Opus, deterministik gürültü ve kısa klip koşulları. Bulgular ve sınırlar kaydedilir.
4. Kullanıcı tarafından satır konuşmacısını düzeltme ve geri alma; geç otomatik sonuç ve revision koruması. Ses centroid'i elle düzeltmeyle değiştirilmez.
5. İlgili yaşam döngüsü/yeniden bağlantı testleri, bağımsız standart/şartname incelemesi, Windows CI, güvenli yayın.

## Kararlar

- Büyük backend yeniden yazımı yerine ölçüm bağımsız modüldedir. Mevcut bounded executor, transkripsiyon önceliği ve RAM kimlik sahipliği korunur.
- Kalıcı ses profili ve otomatik global kişi birleştirme, gerçek kalite ölçümü ve ayrı veri/geri alma sözleşmesi olmadan eklenmez. Satır düzeltme daha küçük, denetlenebilir adımdır.
- Tam gated pipeline ve gerçek Discord hesabı görüşmesi, gerekli kullanıcı model erişimi ve görüşme ortamı olmadan tamamlandı sayılmaz.

## İlerleme

- Benchmark RED: modül yokluğu; GREEN: 24 test +4 alt senaryo; 10.000 parça/5 kimlik.
- Model tanılama ve açık ses deneyi ayrı görevler olarak yürütülür; tracked üretim dosyalarında tek implementer sahipliği korunur.
- Hazırlık durumu, sayısal çıkarım/atlama tanısı ve sabit alanlı indirme tamamlandı.
- Açık insan sesi protokolü kalıcı komut/manifest ile tekrar üretildi; temiz/Opus 10/10, gürültü 8 doğru/1 parçalanma/1 belirsiz. Eşik değişmedi.
- Satır/bölüm ataması ve tek adımlık geri alma, ayrı speaker_version, JSONL ve eski otomatik sonuç koruması tamamlandı.
- İki bağımsız incelemenin ortak P2 bulgusu: açık editör yeni sürümü benimseyebiliyordu. Açılış sürümü korunarak düzeltildi; iki tekrar incelemede bulgu kapandı.
- Son kaynak Windows Electron düzeltme/geri alma ve tam izole smoke kontrolünü geçti. Son CI/yayın kimlikleri tarihli devir notunda tutulur.
- Kapsam sınırı: gerçek Discord/gated pipeline/uzun fiziksel oturum ölçümü yapılmadı; global kişi birleştirme ve büyük backend taşıması eklenmedi. Bağımsız benchmark modülü ve ölçülebilir tanı önceliklendirildi.
