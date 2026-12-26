# <img src="docs/assets/logo.svg" alt="OC-Studio" width="36" align="absmiddle" /> OC-Studio

[![npm version](https://img.shields.io/npm/v/oc-studio?color=cb3837&logo=npm&logoColor=white)](https://www.npmjs.com/package/oc-studio)
[![npm downloads](https://img.shields.io/npm/dm/oc-studio?color=blue&logo=npm&logoColor=white)](https://www.npmjs.com/package/oc-studio)
[![OpenCode: V2 (>=2.6.0)](https://img.shields.io/badge/OpenCode-V2%20(%3E%3D2.6.0)-10b981?logo=terminal&logoColor=white)](https://opencode.ai)
[![Host baseline: v2.6.7 verified](https://img.shields.io/badge/Host%20baseline-v2.6.7%20verified-10b981?logo=checkmarx&logoColor=white)](#-doğrulama-ve-canlı-kabul)
[![Rune GUI: contract 1.23](https://img.shields.io/badge/Rune%20GUI-contract%201.23-8b5cf6)](packages/oc-studio/gui-experimental/plugin.toml)
[![Tests: 2487 Passing](https://img.shields.io/badge/Tests-2487%20Passing-339933?logo=githubactions&logoColor=white)](#-doğrulama-ve-canlı-kabul)
[![Node.js](https://img.shields.io/badge/node-%3E%3D20-339933?logo=nodedotjs&logoColor=white)](packages/oc-studio/package.json)
[![TypeScript](https://img.shields.io/badge/TypeScript-7.x-3178c6?logo=typescript&logoColor=white)](packages/oc-studio/tsconfig.json)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

[Doğrulama ve Canlı Kabul](#-doğrulama-ve-canlı-kabul) · [Öne Çıkanlar](#-öne-çıkanlar) · [Kurulum](#-kurulum) · [Rune Desktop Studio](#-rune-desktop-studio) · [Roller ve Beceriler](#-ajans-rolleri-kreatif-lab-ve-beceriler) · [MCP Sunucuları ve Araçlar](#-paketlenmiş-yerel-mcp-sunucuları-ve-üretim-araçları) · [Mimari](#-mimari-ve-üretim-yaşam-döngüsü) · [Yapılandırma ve Güvenlik](#-yapılandırma-ve-güvenlik) · [Doğrulama ve Paketleme](#-doğrulama-test-ve-paketleme) · [Lisans](#-lisans) · [English](README.md) · [Değişiklik Günlüğü](CHANGELOG.md)

OC-Studio, tek bir npm paketi (`oc-studio`) olarak sunulan yerli bir OpenCode V2 çok ajanlı medya üretim stüdyosudur: Kreatif Direktör koordinasyonundaki altı ajans rolü, açık uçlu brief'ler için bağımsız Kreatif Lab konseyi, kampanya çalışmalarını önizlemek ve karşılaştırmak için yerli Rune Desktop Studio, 14 paketlenmiş yöntem becerisi ve 16 MCP becerisi içeren 4 paketlenmiş yerel MCP sunucusu (`oc-inkscape`, `oc-gimp`, `oc-krita`, `oc-pixabay`). Harici medya ve tasarım uygulamaları, `/oc-doctor` ile bağlanan isteğe bağlı yerel kurulumlar olarak kalır.

4 GB VRAM özellikli makineler için tasarlanmıştır: özgün ve ücretsiz/yerel araçlar birinci sınıftır, yerel LLM veya ücretli dış medya API'si asla zorunlu değildir; ağır veya isteğe bağlı araçlar (`tesseract`, `ema-lightning`, `seslen-tts`, `antv-infographic`) açıkça seçilen seçenekler olarak kalır. Donanıma ve dile duyarlı kurulum, bildirimsel upstream sabitlemeleri ve yerel CMUdict telaffuz sözlüğü içeren Türkçe seslendirme hattı; tekrarlanabilir brief'ten teslimata iş akışını Windows, Linux ve macOS üzerinde sürdürülebilir kılar.

## 📊 Doğrulama ve Canlı Kabul

![OC-Studio v0.1.0 doğrulama ve çapraz işletim sistemi kabul sonuçları](docs/assets/verification-overview.svg)

> **26 Aralık 2026 tarihinde doğrulandı** — OpenCode `v2.6.7` üzerinde, Rune Desktop GUI `contract = "1.23"` sözleşmesiyle: **5 çalışma alanında 130 dosyada 2.487 otomatik test**, çapraz işletim sistemi Doctor doğrulaması (Ubuntu, macOS, Windows), canlı Windows Desktop `v2.6.7` ekran görüntüleri ve canlı macOS `seslen-tts` + CMUdict + `whisper-cli` doğrulaması. Bu sürüm için dürüstçe **NOT_RUN** olarak bildirilenler: her işletim sistemi/GUI bileşiminde kapsamlı canlı Desktop yerleşim gerileme denetimi, ücretli bulut TTS/medya API'leri (yalnızca açık opt-in; asla zorunlu değil) ve üçüncü taraf stok varlıklarının ticari kullanım onayı (kullanıcı sorumluluğundadır). Tüm sürüm geçmişi: [CHANGELOG.md](CHANGELOG.md).

## ✨ Öne Çıkanlar

- **Tek npm paketi** — `oc-studio@0.1.0`; sunucu eklentisi, RPC yüzeyi, Rune Desktop Studio, 6 rol, 14 beceri ve 4 MCP sunucusu (50 araç) birlikte gelir. Ayrı MCP npm paketleri yoktur.
- **Kreatif Lab konseyi** — kör çok modelli fikir üretimi, anonim eleştiri ve üretim öncesi Pareto `concepts.md` kısa listesi; kesinleşmiş istekler konseyi atlar.
- **Yerli Rune Studio** — Önizleme, Öncesi/Sonrası perdesi ile Karşılaştırma, Varlıklar, Ekip, İncele ve canlı HyperFrames/MakeMyClip düzenleyicileri; EN/TR yerelleştirme eşitliği (470 anahtar).
- **Yerel öncelikli araç zinciri** — Inkscape, GIMP 3, Krita 5+, Pixabay, HyperFrames (sabitlenmiş upstream), MakeMyClip, FFmpeg/ffprobe, PySceneDetect ve merkezi `whisper.cpp`; 4 GB VRAM dostu, temel yolda API anahtarı gerekmez.
- **Donanım ve dil duyarlı `/oc-doctor`** — tek onaylı toplu düzeltme, SHA-256 doğrulamalı bildirimsel `upstream-manifest.json` sabitlemeleri, sessiz arka plan güncelleme yoktur.
- **Türkçe seslendirme** — `seslen-tts` / `edge-tts` zinciri, merkezi `whisper.cpp` altyazı hattı ve yerel CMUdict telaffuz sözlüğü. Beş isteğe bağlı doctor hedefi açıkça seçilir (`tesseract`, `ema-lightning`, `seslen-tts`, `cmudict`, `antv-infographic`) ve `"all"` içine asla girmez.
- **Güvenli delege etme** — gerçek ilerleme/döngü tespiti yapan Worker Watchdog, tek basamaklı model yedeği ve efor kilitleri (`/oc-low`, `/oc-balanced`, `/oc-deep`, `/oc-auto`).

## 📦 Kurulum

**Ön koşullar:** OpenCode V2 (`>=2.6.0 <3`; doğrulanan `v2.6.7`, eş bağımlılık `@opencode/plugin >=2.6.0 <3`) ve **PATH üzerinde Node.js `>=20`** — `/oc-doctor` dört paketlenmiş MCP sunucusunu `node` ile çalıştırdığı için bu bir çalışma zamanı ön koşuludur. Harici uygulamalar (Inkscape, GIMP, Krita vb.) doctor'ın kurmayı önerebileceği yerel kurulumlardır.

### 1. npm üzerinden kurulum (önerilen)

Eklentiyi `opencode plugin add oc-studio` ile ekleyin ya da `~/.config/opencode/opencode.json` (`XDG_CONFIG_HOME` ayarlıysa ona uyulur) veya projenin `.opencode/opencode.json` dosyasına bildirin — en güncel sürüm için düz `"oc-studio"`, sabitlenmiş sürüm için `"oc-studio@0.1.0"`:

```json
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": ["oc-studio"]
}
```

OpenCode Desktop'ı yeniden yükleyin (**Settings › Extensions › Plugins** içinde `gui-experimental` onayı istenirse verin), ardından oturumda `/oc-doctor` çalıştırın: donanımınızı ve üretim dillerinizi algılar, paketlenmiş `oc-inkscape` / `oc-gimp` / `oc-krita` / `oc-pixabay` sunucularını (npm kurulumlarında `node_modules/oc-studio/mcps/oc-<adı>/dist/index.js`) ve beceri dizinlerini `opencode.json` içine bağlar, Krita'nın paketlenmiş PyKrita köprüsünü kurar ve eksik yerel araçlar için tek onaylı toplu düzeltme (`oc_doctor_apply`) sunar. Kurulum sonrası, araç gerektiren işlerden önce `/oc-doctor` yeniden çalıştırın.

Kurulumu `opencode plugin list`, `opencode plugin check` (npm güncellemelerini denetler; yerel yolları ve kesin sabitlemeleri atlar) ve `opencode plugin update` komutlarıyla yönetin.

### 2. Geliştirme kopyası (katkıda bulunanlar)

```bash
git clone https://github.com/huseyincig/oc-studio
cd oc-studio
npm ci && npm run verify
```

Bunun yerine yerel paketi `file:///` URL'si ile kaydedin (Windows'ta eğik çizgiler ileri yönlü), örneğin `"plugins": ["file:///C:/path/to/oc-studio/packages/oc-studio"]`; `src/` düzenledikten sonra `npm run build --workspace=packages/oc-studio` derleyip sunucuyu yeniden yükleyin. Önceden derlenmiş `packages/oc-studio/dist/` yapıtları git'te izlenir; taze kopya doğrudan yüklenir.

## 🎨 Rune Desktop Studio

Yerli Rune Desktop Studio (`gui-experimental/`, `plugin.toml` `contract = "1.23"`), OpenCode Desktop içinde kampanya çalışmalarının inceleme yüzeyidir:

- **Önizleme** — tek teslimatı amaçlanan en-boy oranında inceleme, hızlı devir için oturum medyası.
- **Karşılaştırma** — iki sürümün Bölünmüş Karşılaştırması (ya da teslimatın brief/referans ile) ve revizyon farkı için Öncesi/Sonrası perdesi.
- **Varlıklar** — projeye göre çalışma alanı varlıkları; Research yakalamaları ve ikon rozetleri; `projects/<id>/sources/` içindeki asıllar dışa aktarımlarıyla otomatik eşleşir.
- **Ekip** — yapılandırılmış ajansın genel görünümü: Genel Bakış Donut'u, Canvas Akış Grafiği, Yatay Zaman Çizelgesi, Kreatif Lab durumu ve görev Kuyruğu.
- **İncele** — varlık/çalışan/sekme başına oturum sahipli durum ayrıntıları.
- **Canlı Düzenleyiciler** — HyperFrames kompozisyonları ve MakeMyClip zaman çizelgeleri, dışa aktarımdan önce yerinde (Desktop yan Browser) önizlenir.
- **EN/TR eşitliği** — `locales/en.json` ve `locales/tr.json` aynı anahtar kümelerini korur (470 anahtar); her durum ve sayaç gerçek arka uç/dosya durumunu yansıtır.

## 🎯 Ajans Rolleri, Kreatif Lab ve Beceriler

| Rol | Görev |
| --- | --- |
| `creative-director` | Birincil koordinatör: brief alımı, `oc_delegate` planlaması (sıralı/paralel, açık efor), Kreatif Lab başkanlığı, sentez, önizlemeler |
| `brand-strategist` | Müşteri/rakip/sosyal araştırma, hedef kitle içgörüsü, marka belleği, kampanya stratejisi, kreatif brief |
| `copywriter` | Kancalar, metinler, reklam yazıları, başlıklar, sosyal gönderiler ve karuseller, marka sesi |
| `art-director` | Statik tasarım, Inkscape/GIMP/Krita görselleri, karuseller, fotoğraf düzenleme, infografikler |
| `motion-designer` | HyperFrames hareketli grafikler, MakeMyClip/FFmpeg kurgusu, ses ve seslendirme |
| `brand-guardian` | Görsel/metin/marka/teknik kalite denetimi ve teslimat onayı |

Altı rolün tümü `balanced` varsayılan efora sahiptir (`low` / `balanced` / `deep` delege başına seçilir; oturum kilitleri ve `#variant` sabitleri önceliklidir). Her rol birincil model ve tek basamaklı `fallback` yedeğini destekler; kullanıcı sahipli atamalar, özel roller ve efor kilitleri sessizce değiştirilmez. `oc_delegate`, delege başına en fazla 5 `skills` kabul eder.

**Kreatif Lab (bağımsız konsey).** Açık uçlu brief'lerde Kreatif Direktör kör, paralel koltuklara başkanlık eder (salt okunur `creative-lab-seat`; son üretim yapmaz): klişe yasak listesiyle bağımsız fikir üretimi, mekanizma tekilleştirme, anonim eleştiri ve `projects/YYYY-MM-DD-slug/concepts.md` içinde Pareto kısa listesi; ardından onay adımı ve `storyboard.md` devri gelir. Yeter sayı en az 2 kullanılabilir koltuktur; 2 farklı modelin altında konsey, çok modelli konsey iddiası yerine etiketli tek modelli ıraksak fikir turu çalıştırır. Kesinleşmiş üretim istekleri konseyi atlar. Yöntem: `oc-creative-lab`, `oc-creative-ideation`, `oc-creative-critique`.

**14 paketlenmiş beceri** (`packages/oc-studio/skills/`, rolden bağımsız): `oc-creative-direction`, `oc-creative-lab`, `oc-creative-ideation`, `oc-creative-critique`, `oc-brand-strategy-research`, `oc-social-growth-research`, `oc-scene-analysis`, `oc-advertising-copywriting`, `oc-art-direction-design`, `oc-local-image-prep`, `oc-motion-video-production`, `oc-ffmpeg-production`, `oc-voiceover-captions`, `oc-brand-guardian-qa`.

Çalışma, 3 katmanlı çalışma alanında düzenlenir: isteğe bağlı salt okunur `global.sharedLibraryDir` → müşteri/kanal oturum çalışma alanı (kalıcı `brand/` belleği kökte; kampanya alt dizinini değil bu kökü açın) → kampanya başına `projects/YYYY-MM-DD-slug/`. Basit tek seferlik görevler iskele gerektirmez; `/oc-init-client` başlangıç düzenini ezmeden oluşturur.

## 🔧 Paketlenmiş Yerel MCP Sunucuları ve Üretim Araçları

Dört MCP sunucusu **tek `oc-studio` npm paketi içinde paketlenmiştir** — ayrı npm paketleri değildir. `/oc-doctor` bunları otomatik bağlar (npm kurulumlarında `node_modules/oc-studio/mcps/oc-<adı>/dist/index.js`, kopyada `mcps/oc-<adı>/dist/index.js`); çalıştıran araç PATH üzerinde Node.js `>=20`'dir.

| Sunucu | Araç | MCP becerileri | Yerel araç |
| --- | --- | --- | --- |
| `oc-inkscape` | 14 | 5 (temel döngü, sosyal/reklam, logo/marka, tipografi, görsel cila) | Inkscape 1.4.x/1.5+ (vektör, logo, baskı, PDF) |
| `oc-gimp` | 14 | 5 (temel döngü, maske/kompozisyon, renk/rötuş, tipografi/sosyal, dışa aktarma eleştirisi) | GIMP 3.x (fotoğraf rötuşu, kompozisyon, maskeler) |
| `oc-krita` | 14 | 5 (temel döngü, illüstrasyon/resim, konsept sanat, vektör metin, animasyon/renk) | Krita 5+ (`major >= 5`; canlı doğrulanan yerli fırça deneyleri için 6+), çevrimdışı `.kra` + kimlik doğrulamalı loopback PyKrita köprüsü |
| `oc-pixabay` | 8 | 1 (`oc-pixabay-stock`) | Pixabay API (stok fotoğraf/illüstrasyon/vektör/B-roll, 24 saatlik önbellek, atıf defteri) |

Toplam: **50 MCP aracı + 16 MCP becerisi**, sıfır çalışma zamanı bağımlılığı.

Eklenti üretim araçları: `oc_delegate` (efor ve becerilerle rol delege etme), `oc_doctor` / `oc_doctor_apply` (salt okunur ortam denetimi / açık onaylı toplu düzeltmeler), `oc_fonts` (gerçek `checkText` glif kontrollü, anahtarsız font arama/kurulumu), `oc_icons` (anahtarsız Lucide SVG), `oc_infographic` (çevrimdışı AntV infografikleri) ve `oc_qa_check` (SHA-256 kanıtlı teknik teslimat denetimi). Eğik çizgi komutları: `/oc-doctor`, `/oc-init-client`, `/oc-auto`, `/oc-low`, `/oc-balanced`, `/oc-deep`.

Upstream araçlar çatallanmadan doğrudan kullanılır: HyperFrames (`upstream-manifest.json` içinde sabitlenmiş sürüm; `npx hyperframes skills update` ile yenilenir), MakeMyClip Editor (`@makemyclip/editor`, Node >= 24; sistem FFmpeg ve merkezi `whisper.cpp` yeniden kullanılır) ve `oc-ffmpeg-production` ile yönlendirilen sistem FFmpeg/ffprobe. PySceneDetect (`scenedetect-headless`) ve `rembg`, doctor tarafından yönetilen izole ortamlarda yalnızca CPU ile çalışır; `realesrgan-ncnn-vulkan` ise Vulkan GPU (`<= 4 GB VRAM`) kullanır ve GIMP ölçeklendirme yedeğine sahiptir.

## 🧱 Mimari ve Üretim Yaşam Döngüsü

```mermaid
flowchart LR
  U[Kullanıcı] --> CD[Kreatif Direktör]
  CD --> CL[Kreatif Lab Konseyi - kör koltuklar]
  CD --> SP[Uzmanlar - stratejist, metin yazarı, sanat yönetmeni, hareket tasarımcısı, koruyucu]
  SP --> MCP[Paketlenmiş MCP'ler - 50 araç]
  SP --> LT[Yerel Araçlar - HyperFrames, MakeMyClip, FFmpeg]
  MCP --> APP[Yerel uygulamalar - Inkscape, GIMP, Krita, Pixabay, Browser]
  CD --> GUI[Rune Desktop Studio - contract 1.23]
  GUI --> U
```

Sunucu eklentisi (`.` / `./server`), RPC yüzeyi (`./rpc`) ve Rune GUI (`./gui-experimental`; `oc-studio.studio.v1` sözleşmesini, yedek `oc-studio.studio` ile sunar) ayrı giriş noktalarıdır; sınırlı yaşam döngüsü ve tek sahiplik korunur. Üretim brief → araştırma/marka belleği → (açık uçlu işlerde) Kreatif Lab → MCP'ler ve yerel araçlarla uzman üretimi → `oc_qa_check` ve Brand Guardian incelemesi → Studio önizlemesi ve teslimat onayı zincirini izler.

Depo düzeni (katkıda bulunanlar): kök `package.json` (npm çalışma alanları `packages/*` + `mcps/*`, `mcps/_template` hariç), `packages/oc-studio/` (`src/`, `prompts/`, `skills/`, `gui-experimental/`, `tests/`), `mcps/` (`README.md` sözleşme, `_template/` başlangıç şablonu, `oc-inkscape|oc-gimp|oc-krita|oc-pixabay` sunucuları + beceriler) ve [CHANGELOG.md](CHANGELOG.md).

## 🧰 Yapılandırma ve Güvenlik

`oc-studio.json` katmanlar halinde çözülür (sonraki katman öncekini geçersiz kılar): paketlenmiş varsayılanlar (`src/config.ts`) → kullanıcı düzeyi (`$XDG_CONFIG_HOME/opencode/oc-studio.json` ya da `~/.config/opencode/oc-studio.json`; Windows `%APPDATA%` yedeği yalnızca birincil dosya yoksa) → proje (`.opencode/oc-studio.json`, yoksa `<workspace>/oc-studio.json`) → eklenti seçenekleri. İki üst düzey nesne: `global` ve rol kimliğiyle anahtarlanan `roles` (dizi değil).

- `global` anahtarları: `defaultEffort` (genelde `auto`; her rol varsayılanı `balanced`), `directorId`, `assetDirs` (varsayılan `["assets","outputs","exports","deliverables","brand","projects"]`), `sharedLibraryDir` (isteğe bağlı, salt okunur meta veri — asla taranmaz, asla MCP yazma sınırı değildir), `productionLanguages`, `hardware` (`profile`, `preferredVideoEncoder`, `realesrganTileSize` ve `maxHeavyConcurrentJobs` 1–8, `whisperThreads` 1–32, `hyperframesConcurrency` 1–8 geçersiz kılmaları), `watchdog` (`enabled`, `checkIntervalMs`, `silentWarnMs`, `graceAfterNudgeMs`, `activeToolMultiplier`, `maxIdenticalToolCalls`, `maxRepeatedClauses`, `maxInterruptAttempts` 1–5, `maxAlternationRepeats` 2–10), `creativeLab` (`models`, `variantsByModel`), `toolSurfaces` (başlatma/listeleme zaman aşımı, `maxManagedClipProcesses`), `qa` (`totalTimeoutMs`), `fallback` (hız sınırı/geçici/eski model soğuma süreleri).
- `roles.*` anahtarları: `mode`, `model`, `defaultEffort`, `variantsByEffort`, `fallback` (tek basamak `{model, variantsByEffort}` ya da `null`; birincil model yoksa/soğumadaysa kullanılır, kimlik doğrulama/kota/ödeme hatalarından sonra asla kullanılmaz), `promptFile`, `defaultSkills`, `disabled`, `permissions` ve isteğe bağlı `name`, `description`, `instructions`. MCP modülleri burada değil, `opencode.json` altında `mcp` bölümünde kaydedilir.
- **OpenCode Go ön ayarı:** [`examples/oc-studio.opencode-go.json`](packages/oc-studio/examples/oc-studio.opencode-go.json) doğrudan kopyalanabilir önerilen ön ayardır (ayrıca açıkça seçilen `oc-studio-models` doctor hedefi tarafından sunulur). Taşıma notu: modeli zaten olan roller otomatik yükseltilmez — `model` / `variantsByEffort` / `fallback` / `global.creativeLab` alanlarını ön ayardan elle kopyalayın ya da bu anahtarları kaldırıp `oc-studio-models` yeniden uygulayın. Tam varsayılanlar: [`examples/oc-studio.example.json`](packages/oc-studio/examples/oc-studio.example.json).

Güven sınırları: her dosya yolunda symlink kaçış korumalı çalışma alanı kapsayıcılığı; `shell: false` ve açık `argv` ile alt süreçler; ana makine izin listesi, bayt sınırları, yönlendirme sınırları ve SHA-256 doğrulaması içeren yalnızca HTTPS indirmeleri (`GITHUB_TOKEN` yalnızca `api.github.com` adresine gönderilir); Kreatif Lab koltukları salt okunur ve üretim dosyalarına kördür; gizli değerler araç çıktısından ayıklanır; kimlik doğrulama/kota/izin hataları güvenli şekilde kapanır (yedek model yok, sessiz kurulum yok). Ayrıntılar: [packages/oc-studio/README.md](packages/oc-studio/README.md), [mcps/README.md](mcps/README.md).

## ✅ Doğrulama, Test ve Paketleme

`npm run verify` aşağıdaki 8 denetimi sırayla çalıştırır:

1. `typecheck` — çalışma alanlarında TypeScript
2. `typecheck:gui` — Rune Desktop Studio yüzeyi
3. `build` — çalışma alanı derlemeleri ve 4 MCP paketi
4. `test` — tüm çalışma alanı test takımları (`0.1.0` için 2.487 test / 130 dosya)
5. `check:prompts` — istem bütçeleri
6. `check:package` — bildirilen dışa aktarımlar/dosyalar doğru paketlenir
7. `check:secrets` — gizli değer hijyeni
8. `check:repo` — depo hijyeni, terminoloji, EN/TR yerelleştirme eşitliği

Ayrıca `npm run check:upstream` ile manifest sürüklenmesini, yayın öncesi `npm run release:check` / `npm pack --dry-run --workspace=packages/oc-studio` ile paketleme kapısını çalıştırın (bkz. [CHANGELOG.md](CHANGELOG.md)). `packages/oc-studio/src/`, `packages/oc-studio/gui-experimental/`, `mcps/*/src/` ve `scripts/` altındaki kaynak modülleri en fazla 500 satırdır; derlenmiş `dist/` git'te izlenir ve senkron tutulur. Birim/mock testlerin geçmesi canlı Desktop yerleşimini kanıtlamaz — çalıştırılmayan canlı denetimler `NOT_RUN` olarak bildirilir.

## 📄 Lisans

[MIT](LICENSE) — İngilizce kaynak belge: [README.md](README.md).
