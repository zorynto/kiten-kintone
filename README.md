<p align="center">
  <img src="./assets/banner.svg" alt="Zorynto Kiten kintone プラグイン" width="100%" />
</p>

<p align="center">
  <a href="https://zorynto.com/addons/kintone">プラグイン詳細ページ</a> ·
  <a href="https://zorynto.com/docs/guides/kintone-plugin">導入ドキュメント</a> ·
  <a href="https://app.zorynto.com/signup">無料 API キー取得（月 1,000 件）</a> ·
  <a href="https://zorynto.com/playground">Playground</a>
</p>

## 概要

kintone アプリのレコードに登録された日本語住所を **[Zorynto Kiten API](https://zorynto.com/models/kiten)** で分解・検証・ジオコーディングし、指定したフィールドへ書き込むプラグインです。表記ゆれの統一、地図表示用の緯度・経度取得、2 種類の指紋（`住所の指紋` / `地番の指紋`）による重複チェック・名寄せに活用できます。

<p align="center">
  <img src="./assets/flow.svg" alt="kintone プラグイン構成図" width="100%" />
</p>

## 主な機能

| 画面 | 動作 |
|---|---|
| **レコードの追加・編集** | 「住所を整える」ボタンでフィールドへ即座に反映し、保存前に内容を確認できます |
| **保存時の自動実行** | 設定で有効にすると、住所が変更されたときのみ自動実行します（失敗しても保存は止めません） |
| **レコードの詳細** | 「住所を整えて保存」ボタンで結果を反映して保存します |
| **レコード一覧（一括）** | 表示中の絞り込み条件に一致するレコードをまとめて処理します（実行前に利用件数を確認） |

## ビルドとインストール

### 1. プラグイン ZIP の作成

Node.js 22 以上を用意し、以下を実行します。

```bash
git clone https://github.com/zorynto/kiten-kintone.git
cd kintone-kintone
npm install
npm run pack
```

`dist/zorynto-kiten.zip` が生成されます。初回のみ秘密鍵 `kintone.ppk` も作成されます。
**`kintone.ppk` はプラグイン ID を決定する鍵です。安全な場所にバックアップし、公開リポジトリへ含めないでください。**

### 2. kintone への読み込み

1. kintone の **システム管理 → プラグイン → 読み込む** から `dist/zorynto-kiten.zip` をアップロードします。
2. 対象アプリの **設定 → プラグイン** でプラグインを追加し、設定画面を開きます。
3. [Zorynto ダッシュボード](https://app.zorynto.com/signup) で発行した Kiten API キーを入力し、出力先フィールドを割り当てて保存します。

## 設定項目のポイント

- **API キーの保管**: kintone のサーバー側（プロキシ設定）に保存され、利用者のブラウザには渡りません。
- **1 秒あたりの上限（RPS）**: ご契約プラン（Developer: 2 / Starter: 5 / Growth: 20 / Business: 50）に合わせて設定してください。
- **緯度・経度フィールド**: 数値フィールドを作成し、**小数点以下の桁数を 6 以上** に設定してください。座標が未確定の場合は空欄にします（`0, 0` は書き込みません）。
- **一覧一括実行の上限**: 1 回あたり 100〜2,000 件で設定できます。処理済みレコードのスキップにも対応しています。

## 対応環境・注意事項

- PC 画面向けプラグインです（スマートフォン画面は対象外）。
- 書き込み先に指定したフィールドは実行のたびに上書きされます。住所変更後に古い座標が残らないよう、空の結果は空欄で上書きします。
- 本番アプリへ適用する前に、テスト用アプリでフィールド割り当てをご確認ください。

## テストと開発

```bash
npm run check   # 型検査 + 自動テスト
npm run build   # plugin/js のビルドのみ
npm run pack    # kintone プラグイン ZIP の生成
```

## 関連リンク

- [kintone プラグイン解説ページ](https://zorynto.com/addons/kintone)
- [名寄せ・2種類の指紋について](https://zorynto.com/models/kiten/fingerprint)
- [CSV ファイルを登録なしで一括処理（Pay-As-You-Go）](https://app.zorynto.com/payg)
- [その他の Zorynto 公式アドオン](https://github.com/zorynto)

## ライセンス

[MIT License](./LICENSE)
