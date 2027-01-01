# Winc Local Autocomplete

Plugin autocomplete **chạy hoàn toàn cục bộ** (không cần AI/LLM, không cần API key, không tốn RAM/GPU) cho **Winc** (`>= 0.4.0`), viết bằng **Node.js + TypeScript**.

Cung cấp **cả 2 trải nghiệm** cùng lúc:
1. **Popup Completion (`winc/completion`)** — đẩy gợi ý từ **từ điển JSON riêng** + **symbol & key `.env` scan từ workspace local** (kèm ranking theo tần suất & lịch sử chọn `frecency`).
2. **Inline Ghost Text (`winc/setGhostText`, nhấn `Tab` nhận)** — ưu tiên theo thứ tự:
   - Khớp phần còn lại của dòng code gần nhất trong các file đang mở (whole-line prefix)
   - Gợi ý top-1 từ **LSP server đang chạy trong Winc** (`winc/lspServers` + `winc/lspRequest`)
   - Từ điển JSON riêng (`.winc-autocomplete.json`)
   - Identifier trong workspace

## Cài đặt & Kiểm tra

```bash
npm install
npm run typecheck
npm test
npm run check
```

Đóng gói `.zip`:

```bash
npm run pack
```

## Nạp plugin vào Winc

### Cách A: Cài trực tiếp từ Git URL *(khuyên dùng — không cần build)*
1. Mở Winc → **Settings → Plugins → Add Plugin → Install from Git**.
2. Dán URL:
   ```text
   https://github.com/nhathoagn/winc-autocomplete.git
   ```
3. Chấp nhận các quyền plugin yêu cầu (`file`, `edit`, và `process` cho `node`, `tsc`, `vue-language-server`, `svelteserver`, `intelephense`, `gopls`).

### Cách B: Nạp thư mục local (Development Plugin)
1. Mở Winc → **Settings → Plugins → Add Plugin → Load Development Plugin**.
2. Chọn thư mục plugin bạn đã clone (ví dụ `~/Documents/winc-autocomplete`).
3. Chấp nhận các quyền Winc hỏi.

> **Lưu ý:** Bộ từ điển **70 snippet tinh tuyển** cho 6 stack (**React, Vue, Svelte, PHP, NestJS, Go**) đã được đóng gói sẵn tại `data/default-dictionary.json` và **tự động nạp** mà không cần cấu hình `dictionaryPath`.

## Cài đặt Language Server (LSP)

Plugin đã khai báo sẵn `contributes.languageServers` trong `plugin.json` cho 5 LSP server. Bạn chỉ cần cài các binary tương ứng với stack mình dùng:

### 1. React / JS / TS / NestJS, Vue, Svelte, PHP (qua npm)
```bash
npm install -g typescript @vue/language-server svelte-language-server intelephense
```

### 2. Go (`gopls`)
```bash
go install golang.org/x/tools/gopls@latest
```
Sau đó đảm bảo `~/go/bin` nằm trong `PATH` (thêm vào `~/.zshrc` hoặc `~/.bashrc`):
```bash
export PATH="$HOME/go/bin:$PATH"
```

### Xử lý lỗi thường gặp
- **TypeScript 7+ (`tsc --lsp --stdio`):** Plugin dùng LSP tích hợp sẵn của TypeScript 7 (`tsc --lsp --stdio`), **không cần cài `typescript-language-server`**. (Tránh lỗi `Could not find a valid TypeScript installation` do TypeScript 7 không còn file `lib/tsserver.js`.)
- **Cảnh báo `Permission doesn't cover ...`:** Vào **Settings → Plugins → Local Autocomplete → Permissions** duyệt các quyền `process` mới, hoặc **Remove** plugin rồi nạp lại.
- **Winc không tìm thấy binary khi mở từ Finder (macOS):** Nếu `node` / `tsc` / `gopls` cài qua `nvm` hoặc `~/go/bin` chưa được Finder kế thừa vào `PATH`, hãy khởi động Winc từ terminal hoặc tạo symlink các binary cần dùng sang `/opt/homebrew/bin`.
- **Kiểm tra nhanh LSP đã chạy:** Mở một file `.tsx`, `.vue`, `.svelte`, `.php` hoặc `.go` — thanh trạng thái dưới cùng sẽ hiện tên server (ví dụ `TSX  tsc`) thay vì `Not installed`.

## Từ điển riêng (`.winc-autocomplete.json`)

Đặt file `.winc-autocomplete.json` ở thư mục gốc workspace (hoặc cấu hình đường dẫn qua setting `dictionaryPath`). Xem mẫu tại [dictionary.example.json](./dictionary.example.json):

```json
{
  "entries": [
    {
      "label": "trycatch",
      "insertText": "try {\n  $1\n} catch (${2:err}) {\n  $0\n}",
      "snippet": true,
      "kind": "snippet",
      "detail": "Try/Catch block",
      "languages": ["javascript", "typescript", "tsx", "jsx"]
    },
    {
      "label": "API_BASE_URL",
      "kind": "constant",
      "detail": "Project environment key"
    }
  ]
}
```

## Mở rộng từ điển từ các repo code & docs/best-practices

Hỗ trợ **cả 2 cách**, tự nhận thư mục mẹ chứa nhiều repo git con, và trích xuất:
- **Code repos:** `export function/class/interface/type/enum/const` (JS/TS), `def/class/CONST` (Python), exported `func/type` (Go), `pub fn/struct/enum/trait` (Rust), và key `.env*` → gắn nhãn `repo: <tên-repo>`.
- **Docs / best-practices repos (`.md`, `.mdx`):** code block có tag ngôn ngữ (`ts`, `tsx`, `js`, `py`, `go`, `rs`, `bash`, `sql`, `yaml`, `json`, `dockerfile`, `css`, `html`), tự lấy tên symbol chính hoặc slug heading gần nhất, kèm đoạn mô tả ngắn làm `documentation` → gắn nhãn `docs: <tên-repo>`.

### Cách 1: Clone docs/best-practices vào 1 thư mục rồi xuất ra 1 file JSON (`npm run scan-repos`)
```bash
# Quét cả thư mục mẹ chứa nhiều repo docs/code đã clone
npm run scan-repos -- ~/winc-docs -o ~/.winc-docs-dict.json

# Hoặc truyền nhiều thư mục và gộp thêm vào file cũ
npm run scan-repos -- ~/Documents/repo-a ~/Documents/repo-b -o ~/.winc-docs-dict.json --merge
```
Sau đó điền `~/.winc-docs-dict.json` vào setting **Dictionary JSON Path** (`dictionaryPath`) trong Winc.

### Cách 2: Quét trực tiếp trong plugin (`extraScanPaths`)
Vào **Settings → Plugins → Local Autocomplete → Extra Repo Paths**, điền mỗi đường dẫn repo trên 1 dòng (hoặc cách nhau bằng dấu phẩy). Plugin tự quét khi khởi động hoặc khi bấm `Ctrl+Alt+R`.

## Phím tắt

| Phím | Chức năng |
| --- | --- |
| `Tab` | Nhận gợi ý ghost text (Winc xử lý native) |
| `Esc` | Huỷ gợi ý ghost text (Winc xử lý native) |
| `Alt+\` | Gọi ghost text thủ công ngay tại con trỏ |
| `Ctrl+Alt+A` | Bật / tắt plugin (hoặc click trạng thái `AC: Ready (...)` trên status bar) |
| `Ctrl+Alt+R` | Quét lại workspace & nạp lại file từ điển JSON |

## Giới hạn mặc định

- Quét tối đa **300 file** local (bỏ qua `.git`, `node_modules`, `dist`, `build`, `.next`, `target`, `vendor`, file binary và file > 256 KiB).
- Thời gian debounce mặc định **80ms**, timeout hỏi LSP **300ms**.
- Không hỗ trợ gọi `fs` trên workspace remote (SSH) — trên remote vẫn dùng index từ các file đang mở + LSP bridge.
