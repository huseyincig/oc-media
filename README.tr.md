# OC-Studio

OC-Studio, OpenCode Desktop içinde rol tabanlı kreatif işbirliğini koordine eden saf bir OpenCode
V2 AI ajans çalışma alanıdır; ayrıca çalışma sunumunu, karşılaştırmayı ve incelemeyi kolaylaştıran
Rune Desktop Studio sağlar. Tek `oc-studio` npm paketi orkestrasyon eklentisini, Rune Desktop Studio
arayüzünü, altı ajans rolünü, `oc-creative-lab` dahil on iki paketlenmiş yöntem becerisini, dört
bağımlılıksız yerel MCP sunucusunu (`oc-inkscape`, `oc-gimp`, `oc-krita`, `oc-pixabay`) ve bunların
becerileri ile Krita PyKrita köprü kaynağını birlikte içerir. Harici medya/tasarım uygulamaları
isteğe bağlı yerel kurulumlar olarak kalır.

İngilizce kaynak belge: [README.md](README.md).

## Hızlı başlangıç (tek npm paketi)

Ön koşul: OpenCode Desktop / ana sistem v2.6.x. Ayrı MCP npm paketleri gerekmez.

1. Eklentiyi projenin `.opencode/opencode.json` veya genel `~/.config/opencode/opencode.json`
   (`XDG_CONFIG_HOME` ayarlıysa ona uyulur) dosyasına ekleyin:

   ```json
   {
     "$schema": "https://opencode.ai/config.json",
     "plugins": ["oc-studio"]
   }
   ```

2. OpenCode Desktop'ı yeniden yükleyin (**Settings › Extensions › Plugins** içinde
   `gui-experimental` onayı istenirse verin), ardından bir oturumda `/oc-doctor` çalıştırın.
   `/oc-doctor` yerel araçları denetler; paketlenmiş `oc-inkscape`, `oc-gimp`, `oc-krita` ve
   `oc-pixabay` MCP sunucu yolları ile beceri dizinlerini `opencode.json` içine bağlar, Krita'nın
   paketlenmiş PyKrita köprüsünü kurar ve eksik uygulamalar için tek onaylı toplu düzeltme
   (`oc_doctor_apply`) sunar. Kurulum sonrası ortamı doğrulamak için `/oc-doctor` yeniden çalıştırın.

Kaynaktan git kopyasıyla geliştirme için bkz.
[Yerel git kopyasıyla geliştirme](#yerel-git-kopyasıyla-geliştirme-windows-linux-macos).

## Kime yönelik

- Windows üzerinde OpenCode Desktop ile kampanya yürüten kreatif ekipler ve tek kişilik operatörler.
- Tekrarlanabilir brief'ten teslimata iş akışı kuran stüdyo sorumluları.
- Yeni yerel araç entegrasyonunu bağımsız bir MCP modülü olarak ekleyen katkıda bulunanlar.

## Depo düzeni

```text
oc-studio/
|-- package.json                  # npm workspaces kökü ve doğrulama betikleri
|-- tsconfig.base.json            # paylaşılan TypeScript ayarları
|-- packages/
|   `-- oc-studio/                 # çekirdek OpenCode V2 eklentisi ve Desktop Studio
|       |-- prompts/              # altı ajans rol istemi
|       |-- skills/               # on iki paketlenmiş, rolden bağımsız yöntem becerisi
|       |-- gui-experimental/     # Rune Desktop Studio manifesti ve arayüzü
|       |-- src/                  # eklenti kaynağı, RPC ve yapılandırma
|       `-- tests/                # vitest test paketi
|-- mcps/
|   |-- README.md                 # modül sözleşmesi ve kayıt kılavuzu
|   `-- oc-*/                     # dört bağımlılıksız yerel MCP sunucusu + beceriler + PyKrita köprüsü
`-- README.md / README.tr.md      # İngilizce ve Türkçe genel bakış
```

Kök `package.json`, `packages/*` ve `mcps/*` için workspaces tanımlar (`mcps/_template` hariç).
Kök betikler: `npm run build`, `npm run typecheck`, `npm run typecheck:gui`, `npm run test` ve
`npm run verify` (typecheck, GUI typecheck, build ve test sırayla).

## Mimari

### Çekirdek eklenti (`packages/oc-studio`)

`.` (ve `./server` takma adı), `./rpc` ve `./gui-experimental` dışa aktarılır. Sunucu eklentisi
ajans rolleri, yapılandırma, delege etme ve önizlemeleri yönetir; RPC yüzeyi Desktop Studio ile
ana sistem arasında çalışır; GUI yüzeyi `plugin.toml` (contract `1.23`) manifestiyle
`./gui-experimental` altında yüklenir ve `oc-studio.studio.v1` (yedek `oc-studio.studio`)
çapraz eklenti sözleşmesini sunar. Eş bağımlılık `@opencode/plugin >=2.6.0 <3`; kilit dosyası
`@opencode/plugin@2.6.7` çözer.

### Ajans rolleri

| İstem | Görev |
| --- | --- |
| `creative-director.md` | Birincil koordinatör: brief analizi, `oc_delegate` planlaması ve sentez, önizleme |
| `brand-strategist.md` | Müşteri ve rakip araştırması, hedef kitle içgörüsü, kreatif brief |
| `copywriter.md` | Kampanya fikirleri, sloganlar, reklamlar, sosyal gönderiler ve karuseller, kısa video metinleri |
| `art-director.md` | Görsel yön, sosyal gönderiler, hikâyeler, reklamlar, grafik tasarım, fotoğraf düzenleme, referans uyarlama |
| `motion-designer.md` | Reels, kısa tanıtım videoları, animasyon ve hareketli grafikler |
| `brand-guardian.md` | Teslimat öncesi tutarlılık, tipografi, oran, güvenli alan ve uyum incelemesi |

Yetkili metin için `packages/oc-studio/prompts/` dizinine, rol ve komut açıklamaları için
`packages/oc-studio/README.md` dosyasına bakın.

### 3 Katmanlı ajans çalışma alanı

Rol istemleri ve paketlenmiş beceriler çok müşterili çalışma için üç katman düzenler (basit/eski
çalışma alanlarında üst düzey `assets/`, `exports/` ve `deliverables/` kabul edilmeye devam eder):

| Katman | Yol | Açıklama |
| --- | --- | --- |
| 1. İsteğe bağlı Paylaşımlı Medya Kütüphanesi | `global.sharedLibraryDir` (ör. `~/OC-Studio-Workspace/shared-assets/{images,videos,music,sfx,fonts,templates}`) | Salt okunur, müşteriler arası kaynak havuzu; `getState` içinde yalnızca bilgilendirici meta veri olarak çözülür, `assetDirs` veya MCP yazma sınırlarına eklenmez ve çalışma alanı medyası olarak taranmaz. `oc_fonts` ayrıca `<sharedLibraryDir>/fonts` dizinini okur. Kullanılan varlık atıfla birlikte aktif kampanyanın `assets/` dizinine **kopyalanır**; harici bağlantı verilmez ve `oc-pixabay` (`~/.oc-pixabay/library/`) ile yinelenen stok arşivi oluşturulmaz |
| 2. Müşteri / Kişisel Kanal | Aktif oturum çalışma alanı kökü (ör. `clients/<client>/` veya `personal/<channel>/`) | Kalıcı onaylı marka belleği doğrudan kökte: `brand/profile.md`, `brand/brand-kit.json`, `brand/brand-voice.md`; yeniden kullanılabilir varlıklar üst düzey `assets/` altında (`logos/`, `products/`, `images/`, `videos/`, `templates/`). Kampanya brief'leri, rakip araştırması ve taslaklar `brand/` içine yazılmaz |
| 3. Kampanya Projesi | `projects/YYYY-MM-DD-slug/` | Tarih önekli, ASCII uyumlu, kronolojik ve çapraz platform güvenli slug; içerik UTF-8 (DE/TR/EN). Alt dizinler yalnızca gerektikçe oluşturulur: `brief.md`, `research/`, `assets/`, `sources/`, `exports/`, `deliverables/` |

`/oc-init-client` ile mevcut dosyaları ezmeden `brand/`, `assets/` alt dizinleri ve `projects/`
için başlangıç iskeleti oluşturulabilir; ya da müşteri/proje doğal dilde tarif edilip gerekli
dizinler otomatik açılır.

**OpenCode oturum çalışma alanı:** oturum, `brand/` ve `projects/` içeren **müşteri/marka köküne**
(ör. `clients/acme/`) işaret etmelidir; `projects/<id>/` alt dizinine değil. Alt dizin açılması
`brand/` dosyalarını gizler ve yalnızca kökte `projects/<id>/` bulunduğunda görünen Studio proje
seçicisini kaldırır. Studio, `location.directory` kökünü kullanır ve `global.assetDirs` (varsayılan
`["assets", "outputs", "exports", "deliverables", "brand", "projects"]`) altındaki dosyaları
keşfeder; `__brand__` kapsamı yalnızca üst düzey `brand/` ve `assets/` içini filtreler. Ayrıntılar
için [eklenti paket kılavuzu](packages/oc-studio/README.md) ve
[Studio uzantı sözleşmesi](packages/oc-studio/docs/studio-extension-contract.md) belgelerine bakın.

### Paketlenmiş yöntem becerileri

`packages/oc-studio/skills/` altındaki on iki rolden bağımsız beceri; **Kreatif Lab Konseyi**
(`oc-creative-lab`), kreatif yön, marka stratejisi araştırması, sosyal büyüme araştırması, reklam
metin yazımı, görsel yön ve tasarım, yerel görsel hazırlığı, sahne analizi, hareketli video
üretimi, FFmpeg üretimi ve teslimat, seslendirme ve senkron altyazı, teslimat öncesi kalite
incelemesini kapsar. `oc-creative-lab` (**Kreatif Lab Konseyi**) açık uçlu brief'lerde farklı
modellerle kör paralel fikir üretimi, klişe yasak listesi, mekanizma bazlı tekilleştirme, anonim
eleştirme ve Pareto kısa listesini `projects/YYYY-MM-DD-slug/concepts.md` dosyasına yazar; onay
adımının ardından `storyboard.md` devriyle tamamlanır. Kesinleşmiş üretim taleplerinde konsey
atlanır. Yerel araç zinciri: OpenCode Desktop
Browser + `yt-dlp`, `%100` yerel görsel büyütme (`realesrgan-ncnn-vulkan`) ve arka plan kaldırma
(`rembg`), CPU tabanlı PySceneDetect (`scenedetect-headless`), MakeMyClip Editor
(`@makemyclip/editor`), merkezi `whisper.cpp` (`whisper-cli` + `ggml-small.bin`), MCP'ler,
sürümü `packages/oc-studio/upstream-manifest.json` içinde sabitlenmiş HyperFrames, FFmpeg ve
yerel öncelikli seslendirme (`hyperframes tts`, `edge-tts`,
isteğe bağlı `seslen-tts`).
Beceriler somut ajans rol adı veya harici uygulama kodu/iç yükleyici içermez.

### Paketlenmiş yerel MCP modülleri (`mcps/*`)

`mcps/oc-inkscape`, `mcps/oc-gimp`, `mcps/oc-krita` ve `mcps/oc-pixabay`, kendi becerilerini (ve
Krita için `mcps/oc-krita/pykrita` köprü kaynağını) içeren dört bağımlılıksız yerel MCP
sunucusudur. `scripts/bundle-mcps.mjs` bunları paketleme sırasında `packages/oc-studio/mcps/`
altına kopyalar; böylece tek `oc-studio` npm paketi tümünü içerir ve `/oc-doctor` yollarını
`opencode.json` içine bağlar. Harici uygulamalar ise yerel kurulum olarak kalır. Modül sözleşmesi
ve Windows kayıt örnekleri için `mcps/README.md` dosyasına bakın.

## Araç zinciri ve ortam kurulumu

### Hangi iş için hangi araç

| Gereksinim | Araç / entegrasyon |
| --- | --- |
| Vektör grafik, logo, baskı, PDF | Inkscape 1.4.x/1.5+ (paketlenmiş `oc-inkscape` MCP) |
| Veri, süreç ve karşılaştırma infografikleri (statik veya sabit kare tutan zamanlı HyperFrames kompozisyonu; GSAP hareketi ayrıca oluşturulur) | `oc_infographic` (AntV Infographic, çevrimdışı), HyperFrames veya Desktop Browser ile üretilir; Inkscape ile değil |
| Fotoğraf rötuş, kompozisyon, maske | GIMP 3.x (paketlenmiş `oc-gimp` MCP) |
| Dijital resim, illüstrasyon, konsept sanat, 2B kare animasyonu | Krita 5+ (paketlenmiş `oc-krita` MCP + PyKrita köprüsü) |
| Stok fotoğraf, illüstrasyon, vektör, B-roll video | Pixabay (paketlenmiş `oc-pixabay` MCP; 24 saatlik önbellek, çalışma alanına indirme, atıf) |
| Kurgu öncesi sahne sınırları, çekim ritmi, referans anahtar kareler | CPU tabanlı PySceneDetect (`scenedetect-headless`), `oc-scene-analysis`; `research/scenes/<video-slug>/` veya `assets/scenes/<video-slug>/` (`hyperframes keyframes` yalnızca oluşturulmuş HyperFrames kompozisyonları içindir) |
| Röportaj / çok kaynaklı kurgu, transkript kurgusu, sessizlik/tekrar silme, J/L kesimleri, kelime vurgulu altyazı, NLE XML | MakeMyClip Editor (`@makemyclip/editor`, upstream `editor` becerisi / `makemyclip-editor` MCP, Node >= 24), `clip ui` tarayıcı zaman çizelgesi |
| Programlanabilir hareketli grafik, kinetik tipografi, Reels sahneleri, yerel beat/audio analizi, yerel TTS | HyperFrames CLI (sürüm `packages/oc-studio/upstream-manifest.json` içinde sabittir) + izinli upstream becerileri (`hyperframes`, `hyperframes-cli`, `hyperframes-registry`, `media-use`, `reverse-any-video`, `style-sampling`; çatallanmaz) |
| Seslendirme, anlatım, konuşan Reels, senkron altyazı, TR/DE/EN transkripsiyon | Türkçe için birincil motor, `oc_doctor` kurulu bildirdiğinde isteğe bağlı doctor hedefi `"seslen-tts"` (`seslen-tts`), değilse `edge-tts`; diğer diller için `edge-tts` (çevrimiçi sesler, API anahtarsız); çevrimdışı seçenekler: `hyperframes tts` (Kokoro-82M) ve EMA Lightning (Türkçe, tek ses); Azure/ElevenLabs bulut TTS yalnızca açıkça istenirse. Merkezi `whisper.cpp` (`whisper-cli` + `ggml-small.bin`), `oc-voiceover-captions` |
| Özel filtreler (`blackdetect`/`freezedetect`), bağımsız ses miksajı, transkodlama, `ffprobe` QC | Sistem FFmpeg/ffprobe CLI, `oc-ffmpeg-production` |
| Hibrit sosyal/video keşfi, marka belleği, Reels/Shorts/Carousel/YouTube formatları, uzun video dönüştürme | OpenCode Desktop yan Browser (`tools.browser.*`) + `yt-dlp`, `oc-social-growth-research` |
| Yerel 4x büyütme ve ürün arka plan kaldırma (API anahtarı yok, <= 4 GB VRAM) | `realesrgan-ncnn-vulkan` ardından `rembg`, `oc-local-image-prep`; `assets/raw/` -> `assets/clean/*.png` |
| Her dil/yazı için font (anahtarsız arama, sınırlı kurulum, gerçek `checkText` glif kontrolü) | `oc_fonts` (`list` / `search` / `install`; çağrı başına 1 aile, en fazla 4 ağırlık) |
| Lucide SVG ikonları (anahtarsız, talep üzerine) | `oc_icons`; `assets/icons/lucide/` ve `shared-assets/icons/lucide/` altında önbelleğe alınır |
| Müşteri ve rakip siteleri, canlı HTML veya hareket önizlemeleri | Desktop yan Browser (`tools.browser.*`) |
| Teslimat incelemesi, Bölünmüş Karşılaştırma | `oc_studio_preview` |

### Temiz upstream stratejisi

- **Inkscape, GIMP 3, Krita 5+, Pixabay:** `oc-studio` içinde paketlenen dört bağımlılıksız MCP
  sunucusuyla (`oc-inkscape`, `oc-gimp`, `oc-krita`, `oc-pixabay`) bağlanır; yollarını `/oc-doctor`
  bağlar ve ayrı MCP npm paketi gerekmez. PyKrita eklentisi kurulu ve etkinse `oc-krita` canlı
  işlemlerde arka planda sessizce yönetilen bir Krita başlatır (`autoLaunchBridge` /
  `backgroundBridgeActive`, 10 dakikalık boşta durma; `OC_KRITA_AUTO_LAUNCH=0` ile devre dışı).
- **PySceneDetect (`scenedetect-headless`):** `/oc-doctor` tarafından yönetilen izole Python
  ortamında CPU tabanlı sahne/çekim tespiti (global pip veya GIMP/Krita Python'u asla kullanılmaz;
  GPU/API/LLM gereksinimi yoktur). Raw müşteri görüntüsü ve rakip videolarının sahne tespiti ve
  referans anahtar kareleri bu yönteme aittir.
- **MakeMyClip Editor (`@makemyclip/editor`):** upstream `editor` becerisi ve
  `makemyclip-editor` MCP üzerinden doğrudan kullanılır (Node >= 24; `clip ui` zaman çizelgesi
  Desktop sağ Browser bölmesinde önizlenebilir). Sistem FFmpeg'ini `MAKEMYCLIP_FFMPEG_PATH`, tek
  merkezi `whisper.cpp` çalışma zamanını `MAKEMYCLIP_WHISPER_PATH` + `MAKEMYCLIP_WHISPER_MODEL`
  üzerinden yeniden kullanır (değişkenler MCP sunucu ortamında ayarlanır, ajans kabuğunda değil).
  `oc_doctor` `whisper-model` öğesi tek model yolunu bildirir: Linux/macOS'ta
  `~/.cache/oc-studio/whisper/ggml-small.bin`, Windows'ta
  `%LOCALAPPDATA%\oc-studio\cache\whisper\ggml-small.bin` (~466 MiB, çok dilli TR/DE/EN, CPU
  dostu, GPU/API maliyeti yok); doğrudan `whisper-cli` komutlarında bu mutlak yol kullanılır ve
  yinelenen Whisper modeli indirilmez. Zaman çizelgeleri ve NLE XML `sources/`, taslaklar
  `exports/`, onaylı finaller `deliverables/` altında tutulur.
- **HyperFrames (sürüm `packages/oc-studio/upstream-manifest.json` içinde sabitlenmiştir):**
  `heygen-com/hyperframes` kaynağından CLI ve upstream becerileriyle doğrudan kullanılır;
  `npx hyperframes skills update` ile güncellenir, asla çatallanmaz. Yerleşik
  yerel komutlar: `beats <audio> --json` ve
  `audio <file> --only beats,downbeats,bpm,sections,onsets,loudness,silence --quality=local --json`
  (`%100` yerel beat senkronu ve enerji/drop analizi; açıkça `--quality=local`, bulut/HeyGen
  yüklemesi asla değil, Librosa gerekmez), `audio --place-at`, `tts` (Kokoro-82M; dokuz yerel),
  `normalize-audio`, `catalog` / `add` (~450 düzenlenebilir kayıt bloğu), `check`, `compare`,
  `grade-compare`, `keyframes` (yalnızca oluşturulmuş kompozisyonlar) ve `snapshot`.
  **Upstream temel beceriler:** HyperFrames'in tüm temel beceri setini (`hyperframes`,
  `hyperframes-cli`, `hyperframes-registry`, `media-use`, `reverse-any-video`, `style-sampling`)
  olduğu gibi koruyun (silinmez; böylece `hyperframes` eksik core skill hatası vermez). Yerel
  iş akışlarını (`oc-pixabay`, `oc-scene-analysis`, `oc-voiceover-captions`, yerel miksaj/SFX/LUT)
  tercih edin; kullanıcı açıkça anahtar/kredi sağlamadıkça ücretli bulut üretim komutlarını
  çağırmayın.
- **FFmpeg / ffprobe:** sistem CLI'leri olarak doğrudan kullanılır (`oc-ffmpeg-production`):
  H.264/AAC profilleri, bağımsız sidechain ducking, UTF-8 ASS/SRT altyazı gömme,
  `blackdetect`/`freezedetect` ve teslimat doğrulaması. **Tek ses seviyesi sahibi:**
  `hyperframes normalize-audio` yalnızca tek tek kliplerin sesini ayarlar; final miksajın ses
  seviyesi yalnızca MakeMyClip zaman çizelgelerinde MakeMyClip'e (-14 LUFS), diğer durumlarda
  iki geçişli `ffmpeg loudnorm` işlemine (-14 LUFS, <= -1.0 dBTP) aittir — ikisi asla birlikte
  kullanılmaz, aynı miksaj çift normalize edilmez. Auto-Editor lisans sınırları nedeniyle bilinçli
  olarak hariç tutulur; FFmpeg yerel filtreleri ve MakeMyClip sessizlik/tekrar silme aynı işi
  karşılar.

### `/oc-init-client`

`/oc-init-client`, aktif oturum çalışma alanında kayıtlı bir slash komutudur. Eksik `brand/`,
`assets/` (`logos/`, `products/`, `images/`, `videos/`, `templates/`) ve `projects/` dizinleri ile
başlangıç `brand/profile.md`, `brand/brand-kit.json`, `brand/brand-voice.md` dosyalarını oluşturur;
mevcut girdileri atlar ve asla ezmez. Müşteri ve kampanyalar doğal dilde de oluşturulabilir.

### `/oc-doctor`, `oc_doctor` ve `oc_doctor_apply`

Kurulum, eksik yerel uygulama/MCP ve araç güncellemeleri için `/oc-doctor` ya da **salt okunur**
`oc_doctor` kullanılır. Koordinatör eksik/eski öğeleri kullanıcının dilinde sunar ve tümünü veya
seçilenleri kurmak için **bir kez** sorar; tek `oc_doctor_apply` (`confirm: true`) çağrısı toplu
kurulumu yapıp ortamı yeniden doğrular. Windows'ta UAC istemi veya yeni CLI için PATH yenilemesi
gerekebilir; Krita köprüsü canlı işlemde arka planda sessizce başlatılır. Kurulum sonrası
`oc_doctor` ile yeniden kontrol edin.

Doctor tarafından yönetilen yerel CLI hedefleri ayrıca `yt-dlp`, `realesrgan`,
`rembg`, `scenedetect-headless`, `edge-tts` (Türkçe'de yedek; EN/DE ve diğer dillerde varsayılan
ve hızlı senkron altyazı için izole ortamda `/oc-doctor` tarafından kurulan ve denetlenen yerel
TTS CLI), merkezi `whisper.cpp` ve
`@makemyclip/editor` (Node >= 24) içerir; `rembg`, `scenedetect-headless` ve `edge-tts` izole
`uv tool` / `pipx` / yönetilen venv ile kurulur. Yerel görsel CLI yoksa GIMP 3 maskelerine ve
LoHalo/NoHalo ölçeklemeye; `scenedetect` yoksa FFmpeg `select='gt(scene,0.3)'` anahtar kare
düşmesine geçilir.

`tesseract`, `ema-lightning`, `seslen-tts` (birincil Türkçe TTS), `antv-infographic`,
`oc-studio-models` ve `repo-update` yalnızca açıkça seçilen doctor hedefleridir; `targets: ["all"]`
içine asla girmezler. `repo-update` yalnızca temiz çalışma ağacına sahip yerel git kopyalarında
`git pull --ff-only`, `npm install` ve `npm run build` çalıştırır.

## Yerel git kopyasıyla geliştirme (Windows, Linux, macOS)

Kaynaktan çalışmak için `https://github.com/huseyincig/oc-studio` adresini kopyalayıp
`packages/oc-studio` dizinini doğrudan kaydedin. Ön koşul: OpenCode Desktop v2.6.x (hedef ana
sistem 2.6.7). TypeScript kaynağını düzenlemek veya test süitesini çalıştırmak için npm'li
Node.js gerekir; önceden derlenmiş `packages/oc-studio/dist/` yapıtları git'te izlenir.

1. Eklentiyi projenin `.opencode/opencode.json` veya genel V2 yapılandırması
   (`~/.config/opencode/opencode.json`, `XDG_CONFIG_HOME` ayarlıysa ona uyulur) içinde, eğik
   çizgili `file:///` URL'siyle kaydedin:

   ```json
   {
     "$schema": "https://opencode.ai/config.json",
     "plugins": ["file:///C:/path/to/oc-studio/packages/oc-studio"]
   }
   ```

   Bu biçim `packages/oc-studio` yerel git kopyasını yükler; tek npm paketi için yukarıdaki
   Hızlı başlangıç'taki `"plugins": ["oc-studio"]` kullanılır. Kaydı `opencode plugin list` ile
   doğrulayabilirsiniz.

2. **Desktop GUI onayı:** **OC-Studio** paneli ve GUI kaynaklı `oc_studio_preview` aracı
   için **Settings › Extensions › Plugins** içinde `gui-experimental` bölümünü onaylamanız
   gerekebilir.

3. **Kaynağı yerel değiştiriyorsanız:** `npm install` ve `npm run verify` çalıştırın. `src/`
   altını değiştirdikten sonra `npm run build --workspace=packages/oc-studio` ile derleyip sunucuyu
   yeniden yükleyin; `prompts/*.md`, `skills/oc-*/SKILL.md` veya `oc-studio.json` değişiklikleri
   için de sunucuyu yeniden yükleyin.

## Katmanlı `oc-studio.json` yapılandırması

`oc-studio.json` katmanlar halinde çözülür (sonraki katman öncekini geçersiz kılar): paketlenmiş
varsayılanlar (`packages/oc-studio/src/config.ts`), kullanıcı düzeyi
(`$XDG_CONFIG_HOME/opencode/oc-studio.json` veya `~/.config/opencode/oc-studio.json`; Windows'ta
yalnızca birincil dosya yoksa `%APPDATA%\opencode\oc-studio.json`), çalışma alanı/proje düzeyi
(`.opencode/oc-studio.json`, yoksa `<workspace>/oc-studio.json`) ve eklenti seçenekleri.

Uygulanan şekil iki üst düzey nesneden oluşur: `global` (`defaultEffort`, `directorId`,
`assetDirs`, isteğe bağlı `sharedLibraryDir`, isteğe bağlı `watchdog`) ve rol kimliğiyle
anahtarlanan `roles` nesnesi (dizi değil). `assetDirs` varsayılanı
`["assets", "outputs", "exports", "deliverables", "brand", "projects"]` şeklindedir. Rol
girdileri `mode`, `model`, `defaultEffort`, `variantsByEffort`, `promptFile`, `defaultSkills`,
`disabled`, `permissions` (ve isteğe bağlı `name`, `description`, `instructions`) alanlarını kabul
eder. İsteğe bağlı MCP modülleri `oc-studio.json` içinde değil, `opencode.json` altındaki `mcp`
bölümünde kaydedilir. Tam altı rollü varsayılan yapılandırma
[`packages/oc-studio/examples/oc-studio.example.json`](packages/oc-studio/examples/oc-studio.example.json)
dosyasındadır.

`global.watchdog` Worker Watchdog'u yapılandırır: `enabled`, `checkIntervalMs`, `silentWarnMs`,
`graceAfterNudgeMs`, `activeToolMultiplier`, `maxIdenticalToolCalls` ve `maxRepeatedClauses`.
Kör duvar saati sınırları yerine delege edilen alt oturumların **gerçek ilerlemesini** (akışkan
muhakeme/çıktı farkları, araç/kabuk etkinliği) ve tekrar/araç döngülerini denetler: etkin ilerleme
uzmanı ayakta tutar, sessiz çalışan önce uyarılır ve araç etkinken `activeToolMultiplier` ile
uzatılan hoşgörü penceresinden sonra kesilir; aynı araç çağrıları veya yinelenen cümleler döngü
olarak algılanır. Donmuş ya da döngüye girmiş çalışan kesildiğinde `oc-studio-worker-recovery` notu
ve telemetrisi (`reason`, `phase`, `reasoningChars`, `toolCount`, `lastTool`) eklenir; Kreatif
Direktör yalnızca bir kez yeni alt oturumda yeniden dener, sağlıklı ilerleyen uzmanı kesmez.

## Uyumlu efor: Düşük / Dengeli / Derin

Efor, `oc_delegate` ile işin riskine göre seçilir: `low` (hızlı taslak, tek format kontrolü),
`balanced` (standart kampanya varlığı, tek revizyon döngüsü), `deep` (marka belirleyici iş, çok
formatlı kampanya, yeni pazar). `/oc-low`, `/oc-balanced`, `/oc-deep` ve `/oc-auto` oturum kilitleri
delegasyon başına `effort` değerinden önceliklidir; `/oc-auto` kilidi kaldırır.

## Masaüstü yetenekleri

- **Yan Browser (`tools.browser.*`):** müşteri ve rakip siteleri, herkese açık sosyal sayfalar, canlı
  HTML/SVG/hareket önizlemeleri.
- **`open_file` / `Session media`:** üretilen dosyaları açma, görsel veya video materyali inceleme.
- **`oc_studio_preview`:** Studio Preview, Split Compare veya Browser modunda sunum.
- **`oc_delegate`:** açık efor düzeyiyle rollere sıralı veya paralel görev atama.
- **`oc_fonts`:** gerçek `checkText` glif kontrollü, anahtarsız açık kaynak font arama/kurulumu.
- **`oc_icons`:** Lucide SVG ikonlarını API anahtarı olmadan getirir ve önbelleğe alır.
- **`oc_infographic`:** AntV şablonlarını listeler; çevrimdışı infografikleri statik olarak veya
  sabit kare tutan zamanlı bir HyperFrames kompozisyonu olarak üretir (GSAP hareketi ayrıca
  oluşturulur).
- **`oc_qa_check`:** bitmiş dosyalarda otomatik teknik kalite denetimi (akışlar, siyah/donuk/sessiz
  aralıklar, beklenen boyut/süre) ve `qa-report.json` içinde SHA-256 kanıtları; içerik kalitesini
  değerlendirmez (yalnızca Kreatif Direktör ve Brand Guardian).
- **`oc_doctor` / `oc_doctor_apply`:** salt okunur ortam kontrolü ve onaylı toplu düzeltmeler.

## Dosya başına 500 satır sınırı

Bu çalışma alanındaki her dosya **en fazla 500 satırdır**.

## Ek okuma

- [İngilizce genel bakış](README.md)
- [Eklenti paket kılavuzu](packages/oc-studio/README.md)
- [Rol istemleri](packages/oc-studio/prompts/)
- [Paketlenmiş beceriler](packages/oc-studio/skills/)
- [Modüler MCP'ler ve kayıt](mcps/README.md)
