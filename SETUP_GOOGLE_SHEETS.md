# Google Sheets 設定指南

本指南說明如何設定 Google Apps Script 來同步練習紀錄和樂曲標註。

## 建立 Google 試算表

1. 前往 [Google Sheets](https://sheets.google.com/)
2. 建立新的空白試算表
3. 將試算表重新命名為「Trumpet Practice Log」

## 新增 Apps Script

1. 在試算表中，點擊 **擴充功能** → **Apps Script**
2. 會開啟一個新的標籤頁面
3. 刪除預設的 `Code.gs` 內容
4. 複製 `google-apps-script/Code.gs` 的全部內容
5. 貼上到 Apps Script 編輯器中
6. 點擊 **儲存** (磁碟圖示)

## 部署 Web App

1. 點擊右上角的 **部署** → **新增部署**
2. 點擊齒輪圖示，選擇 **Web 應用程式**
3. 設定：
   - **說明**：Trumpet Sheet Reader Sync
   - **執行身份**：選擇「我」
   - **存取權限**：選擇「所有人」
4. 點擊 **部署**
5. 第一次部署時 Google 會要求授權，選擇你的帳號 → **進階** → **前往（不安全）** → **允許**（這是你自己的腳本，只存取這份試算表）
6. 複製顯示的 **Web 網址**（結尾是 `/exec`，不要用結尾是 `/dev` 的測試網址）

> `PracticeLog` 與 `Annotations` 兩個工作表會在第一次連線時自動建立，所有欄位都設為純文字格式，避免 Google Sheets 把日期或 `2` 之類的值自動轉換。

### （選用）用環境變數預設網址

在 GitHub 儲存庫的 **Settings → Secrets and variables → Actions → Variables** 新增 `VITE_APPS_SCRIPT_URL`，部署後所有裝置都會預設使用此網址；在「設定」裡貼上的網址會優先使用。

## 在應用程式中設定

1. 打開已部署的 Trumpet Sheet Reader 網站
2. 點擊右上角的 **設定**
3. 將複製的 Web 網址貼上
4. 點擊 **測試連線 / 同步**
5. 確認連線成功後，點擊 **儲存**

## 資料結構

### PracticeLog 工作表
| 欄位 | 說明 |
|------|------|
| id | 練習紀錄唯一 ID |
| date | 日期 (YYYY-MM-DD) |
| timestamp | ISO 8601 時間戳記 |
| songId | 樂曲 ID |
| title | 樂曲標題 |
| transpose | 移調半音數 |
| notes | 選填備註 |

### Annotations 工作表
| 欄位 | 說明 |
|------|------|
| songId | 樂曲 ID |
| transpose | 移調半音數 |
| measuresPerRow | 每行小節數 |
| fingeringNoteIds | 指法標註 (JSON 陣列) |
| octaveDownNoteIds | 低八度標註 (JSON 陣列) |
| updatedAt | 最後更新時間 |

## 常見問題

### CORS 錯誤
如果看到 CORS 錯誤，請確認：
- 部署時選擇「所有人」存取權限
- 使用 `Content-Type: text/plain;charset=utf-8` 發送 POST 請求

### 資料未同步
- 檢查網路連線
- 確認 Apps Script 網址正確
- 嘗試點擊「測試連線 / 同步」手動同步

- 離線時的新增／刪除會先存在本機，網路恢復或點擊頁首的「未同步 · 重試」時自動上傳

### 修改 Apps Script 代碼（更新 `Code.gs` 後必做）
1. 前往 Apps Script 編輯器，貼上新版 `Code.gs` 並儲存
2. 點擊 **部署** → **管理部署**
3. 點擊鉛筆（編輯）圖示，在「版本」選擇 **新版本**，再按 **部署**
4. 這樣網址不變；若改用「新增部署」，會得到新的網址，需要重新貼到「設定」中