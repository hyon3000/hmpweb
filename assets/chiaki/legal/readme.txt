CHiAKi（DiffSinger／OpenUtau 聲庫 / 音源 / voicebank）

========================================
中文
========================================

- 聲音：CHiAKi
- 插畫：shONe
- 角色設計：涼風千秋、亞莓

使用方式
- 把整個 Chiaki 資料夾（或 Chiaki.zip）拖進 OpenUtau 安裝，歌手選 CHiAKi。
- 音素器選 DiffSinger 對應語言的 phonemizer（例如日文選 DiffSinger Japanese）。
- 已內建：聲線混合、句首母音自動 vf（清楚的起音）、休止靜音、清晰度與頻譜校正。不需要額外設定或後處理。
- 建議渲染步數：Acoustic 20、Variance 40、Pitch 10。
- 建議音域：C3–G5（最穩定）；G#2–B2 與 G#5 可用；高於 G#5 咬字會不清楚，建議移調。

支援語言
- 日、中、英、韓、法、西、義、葡、德、俄、波、烏、泰。
- 芬蘭文、拉丁文（教會拉丁文）：要安裝 DiffSinger Finnish／Latin Phonemizer 外掛，OpenUtau Chiaki 已內建。
- 白俄、保加利亞、馬其頓、塞爾維亞／克羅埃西亞／波士尼亞、寮、加泰隆尼亞、加利西亞、印尼、馬來、世界語、斯瓦希里、夏威夷、毛利：沒有經過訓練，由現有的音素組成，口音會比較重。要安裝 Chiaki Extra Languages 外掛（每個語言一個音素器）。寮語一個音符寫一個音節。

使用規約
- 使用前請閱讀 terms.txt（中／日／英）。重點：作品可商用、可販售、可 R-18；可內嵌在作品中隨作品散布，收費的內嵌作品請來信通知；可把生成的語音當導唱用 RVC 等轉換成其他聲音後發表，請標示「Guide Vocal: CHiAKi (DiffSinger)」；可用生成的語音訓練衍生模型（衍生模型限研究與非營利）；禁止冒充本人或官方、抽取模型權重、單獨散布或販售聲庫本身。每個版本適用它隨附的規約，之後的更新不影響已下載的版本。
- 內附的聲碼器 chiaki_vocoder 2026.12.1 是為本聲庫從零訓練的 NSF-HiFiGAN，採用 Apache License 2.0，詳見 dsvocoder/LICENSE 與 dsvocoder/NOTICE.txt。用本聲庫做出的作品可以商用。
- 音色偏移（SHFC）可以用，但比 PC-NSF-HiFiGAN 不自然，建議不要低於 −7 半音。
- 立繪與圖示由 shONe 繪製，著作權屬於 shONe。兩者可以用在與本聲庫相關的頁面與作品（例如 介紹文章、歌曲封面或 MV），其他用途請先聯絡；不能用在周邊商品，也不能用來表達政治、宗教等特定立場的主張。


========================================
日本語
========================================

- 声：CHiAKi
- イラスト：shONe
- キャラクターデザイン：涼風千秋、亜莓

使い方
- Chiaki フォルダ（または Chiaki.zip）を OpenUtau にドラッグ＆ドロップしてインストールし、歌手に CHiAKi を選んでください。
- フォネマイザーは言語に合った DiffSinger のものを選んでください（例：日本語なら DiffSinger Japanese）。
- 声質ブレンド、語頭母音の自動 vf（はっきりした立ち上がり）、休符の無音化、明瞭度とスペクトルの補正を内蔵しています。追加の設定や後処理は不要です。
- 推奨レンダリングステップ数：Acoustic 20、Variance 40、Pitch 10。
- 推奨音域：C3–G5（最も安定）。G#2–B2 と G#5 も使えます。G#5 より上は発音が不明瞭になるので、移調をおすすめします。

対応言語
- 日本語、中国語、英語、韓国語、フランス語、スペイン語、イタリア語、ポルトガル語、ドイツ語、ロシア語、ポーランド語、ウクライナ語、タイ語。
- フィンランド語、ラテン語（教会ラテン語）：DiffSinger Finnish／Latin Phonemizer プラグインが必要です（OpenUtau Chiaki には同梱済み）。
- ベラルーシ語、ブルガリア語、マケドニア語、セルビア／クロアチア／ボスニア語、ラオ語、カタルーニャ語、ガリシア語、インドネシア語、マレー語、エスペラント、スワヒリ語、ハワイ語、マオリ語：学習しておらず、既存の音素の組み合わせで発音するため、訛りが強めです。Chiaki Extra Languages プラグイン（言語ごとにフォネマイザーが一つ）が必要です。ラオ語は一つのノートに一音節を書いてください。

利用規約
- 使用前に terms.txt（中／日／英）をお読みください。要点：作品の商用利用・販売・R-18 が可能。作品に組み込んで一緒に配布することも可能で、有料の作品に組み込む場合はメールでお知らせください。生成した音声をガイドボーカルとして RVC などで別の声に変換して公開できます（「Guide Vocal: CHiAKi (DiffSinger)」と表記してください）。生成した音声で派生モデルを学習できます（派生モデルは研究・非営利目的に限る）。本人や公式へのなりすまし、モデルの重みの抽出、音源そのものの単体での配布・販売は禁止です。各バージョンには同梱の規約が適用され、その後の更新はダウンロード済みのバージョンに影響しません。
- 同梱のボコーダー chiaki_vocoder 2026.12.1 は本音源のためにゼロから学習した NSF-HiFiGAN で、Apache License 2.0 です。詳細は dsvocoder/LICENSE と dsvocoder/NOTICE.txt を参照してください。本音源で制作した作品は商用利用できます。
- トーンシフト（SHFC）は使えますが、PC-NSF-HiFiGAN より不自然になります。−7 半音より下げないことをおすすめします。
- 立ち絵とアイコンは shONe 氏によるもので、著作権は shONe 氏にあります。どちらも本音源に関係するページや作品（紹介記事、曲のジャケットや MV など）で使えます。それ以外の用途は事前にご連絡ください。グッズや、政治・宗教など特定の立場の主張を表現する用途には使えません。


========================================
English
========================================

- Voice: CHiAKi
- Illustration: shONe
- Character design: Suzukaze Chiaki, ArmeCyan

Usage
- Drag the whole Chiaki folder (or Chiaki.zip) into OpenUtau to install it, then select CHiAKi as the singer.
- Pick the DiffSinger phonemizer for your language (e.g. DiffSinger Japanese for Japanese).
- Built in: voice blending, automatic vf on phrase-initial vowels (clean onsets), silence on rests, and clarity and spectral correction. No extra setup or post-processing is needed.
- Recommended render steps: Acoustic 20, Variance 40, Pitch 10.
- Recommended range: C3–G5 (most stable). G#2–B2 and G#5 are usable. Above G#5 the pronunciation becomes unclear; transpose if needed.

Languages
- Japanese, Chinese, English, Korean, French, Spanish, Italian, Portuguese, German, Russian, Polish, Ukrainian, Thai.
- Finnish and Latin (Ecclesiastical): require the DiffSinger Finnish / Latin Phonemizer plugins, which OpenUtau Chiaki already includes.
- Belarusian, Bulgarian, Macedonian, Serbian/Croatian/Bosnian, Lao, Catalan, Galician, Indonesian, Malay, Esperanto, Swahili, Hawaiian, Maori: not trained; they are built from existing phonemes and will have a stronger accent. Require the Chiaki Extra Languages plugin (one phonemizer per language). For Lao, write one syllable per note.

Terms of use
- Read terms.txt (Chinese / Japanese / English) before use. In short: works may be used commercially, sold, and R-18; the voicebank may be embedded in works and distributed with them, and if such a work charges its users, let us know by email; generated audio may be used as a guide vocal and converted into another voice with RVC and the like, credited as "Guide Vocal: CHiAKi (DiffSinger)"; you may train derived models on generated audio (derived models are for research and non-commercial use only); impersonating the creator or the official project, extracting model weights, and distributing or selling the voicebank itself on its own are not allowed. Each version is governed by the terms bundled with it; later updates do not affect versions already downloaded.
- The bundled vocoder chiaki_vocoder 2026.12.1 is an NSF-HiFiGAN trained from scratch for this voicebank, licensed under the Apache License 2.0; see dsvocoder/LICENSE and dsvocoder/NOTICE.txt. Works made with this voicebank may be used commercially.
- Tone shift (SHFC) works but sounds less natural than with PC-NSF-HiFiGAN; keep it above −7 semitones.
- The portrait and icon are drawn by shONe, who holds the copyright. Both may be used on pages and works related to this voicebank, such as introductory articles and song cover art or music videos, Contact us first for any other use. They may not be used on merchandise or to express a political, religious or other partisan position.
