# Đưa app lên Cloudflare (miễn phí)

Sau khi làm xong, app chạy ở địa chỉ `https://<tên-dự-án>.pages.dev`, chỉ email của bạn đăng nhập được,
và kho, xe, đơn, danh bạ điểm giao, cài đặt, lịch sử xếp xe được lưu trên máy chủ, dùng chung giữa điện thoại và máy tính.

Mọi thứ nằm trong gói miễn phí của Cloudflare (Pages, D1, Zero Trust tối đa 50 người dùng). Mất khoảng 15 phút, chỉ làm 1 lần.

## 1. Tạo dự án Pages từ GitHub
1. Tạo tài khoản tại https://dash.cloudflare.com/sign-up (miễn phí).
2. Vào **Workers & Pages** → **Create** → tab **Pages** → **Connect to Git** → cho phép Cloudflare đọc repo `xep-xe-toi-uu`.
3. Cấu hình build:
   - Production branch: `main`
   - Framework preset: **None**
   - Build command: *để trống*
   - Build output directory: `/` (hoặc để trống)
4. Bấm **Save and Deploy**. Ghi lại địa chỉ `https://<tên-dự-án>.pages.dev`.

Từ giờ mỗi lần có commit vào `main`, Cloudflare tự triển khai lại.

## 2. Tạo cơ sở dữ liệu D1 và gắn vào dự án
1. **Storage & Databases** → **D1 SQL Database** → **Create** → đặt tên `xepxe` → Create.
   (Bảng dữ liệu được app tự tạo ở lần chạy đầu, không cần chạy SQL.)
2. Mở dự án Pages → **Settings** → **Bindings** → **Add** → **D1 database**:
   - Variable name: `DB` (đúng chữ hoa)
   - D1 database: `xepxe`
   - Làm cho cả **Production** và **Preview** nếu giao diện tách riêng hai môi trường.

## 3. Bật đăng nhập bằng Cloudflare Access
1. Vào **Zero Trust** (menu trái). Lần đầu sẽ được hỏi tên nhóm (team name), ví dụ `nhat-xepxe`, và chọn gói **Free**.
   Tên miền đăng nhập của bạn là `<team-name>.cloudflareaccess.com`.
2. **Access** → **Applications** → **Add an application** → **Self-hosted**:
   - Application name: `Xếp Xe`
   - Session duration: `1 month` (đỡ phải đăng nhập lại trên điện thoại)
   - Public hostname: domain `<tên-dự-án>.pages.dev`. Bấm thêm một hostname nữa: `*.<tên-dự-án>.pages.dev` (để bảo vệ cả các bản xem trước).
3. Thêm policy: Action **Allow**, Include → **Emails** → nhập email của bạn. Lưu lại.
4. Mở lại ứng dụng vừa tạo, phần **Overview** (hoặc Basic information) có **Application Audience (AUD) Tag**: sao chép chuỗi này.

Cách đăng nhập mặc định là **One-time PIN**: nhập email, Cloudflare gửi mã 6 số vào hộp thư.

## 4. Khai báo biến môi trường cho dự án Pages
Dự án Pages → **Settings** → **Variables and Secrets** → thêm (Production, và Preview nếu có):

| Tên | Giá trị |
| --- | --- |
| `ACCESS_TEAM_DOMAIN` | `<team-name>.cloudflareaccess.com` |
| `ACCESS_AUD` | chuỗi AUD Tag ở bước 3.4 |

Máy chủ kiểm tra chữ ký đăng nhập bằng hai giá trị này, nên dù ai đó vượt được trang đăng nhập cũng không đọc được dữ liệu.

**Không** khai báo biến `DEV_USER` trên Cloudflare: biến này tắt kiểm tra đăng nhập, chỉ dùng khi chạy thử trên máy.

## 5. Triển khai lại và kiểm tra
1. **Deployments** → bản mới nhất → **Retry deployment** (để nhận D1 và biến môi trường).
2. Mở `https://<tên-dự-án>.pages.dev` → trang đăng nhập Cloudflare → nhập email → nhập mã.
3. Góc trên bên phải có biểu tượng ☁ màu xanh nghĩa là đã lưu lên máy chủ.
4. Mở cùng địa chỉ trên điện thoại, đăng nhập cùng email → dữ liệu giống máy tính. Cài lên màn hình chính như trước.

Biểu tượng đồng bộ:

| Biểu tượng | Ý nghĩa |
| --- | --- |
| ☁ xanh | Đã lưu lên máy chủ |
| ● | Có thay đổi, sắp lưu |
| ⟳ | Đang lưu / đang kết nối |
| ⚠ | Mất mạng (vẫn lưu trên máy, tự gửi khi có mạng), hoặc phiên đăng nhập hết hạn (chạm để tải lại) |

Nếu sửa trên hai thiết bị khi một bên mất mạng, lúc có mạng lại app sẽ hỏi giữ bản nào.

## 6. (Tuỳ chọn) Tìm đúng số nhà bằng Goong
Ô tìm địa chỉ mặc định dùng dữ liệu OpenStreetMap (Photon), thường thiếu số nhà ở Việt Nam. Goong (goong.io) có dữ liệu số nhà đầy đủ; gói miễn phí khoảng 1.000 lượt/ngày, không cần thẻ.

1. Vào https://account.goong.io, đăng nhập bằng Google hoặc đăng ký bằng email. Tài khoản được kích hoạt tự động (có thể mất tới 24 giờ).
2. Bổ sung số điện thoại trong phần thông tin tài khoản (cần có mới tạo được khoá).
3. Màn hình **Tổng quan** → thẻ **API Key** → **Tạo Key** → ô **Kiểu API Key** chọn **API Key** (không phải *Maptiles key*). Không cần đặt giới hạn trang web/IP (khoá chỉ nằm trên máy chủ Cloudflare). Sao chép chuỗi khoá.
4. Cloudflare → dự án Pages → **Settings** → **Variables and Secrets** → **Add** → kiểu **Secret**, tên `GOONG_API_KEY`, giá trị là khoá vừa chép (Production).
5. **Deployments** → **Retry deployment** bản mới nhất.

App gọi Goong qua `/api/geo` nên khoá không lộ ra trình duyệt và chỉ người đã đăng nhập mới dùng được. Khi chưa có khoá, Goong lỗi hoặc hết lượt trong ngày, ô tìm kiếm tự quay về Photon.

## Chuyển dữ liệu đang có trên máy lên máy chủ
Nếu điện thoại/máy tính đã có dữ liệu ở bản GitHub Pages cũ: menu ⋯ → **Xuất file** ở bản cũ, rồi mở bản Cloudflare → menu ⋯ → **Nhập file**.
(Dữ liệu trình duyệt gắn với từng địa chỉ web, nên bản `pages.dev` không tự thấy dữ liệu của bản `github.io`.)

## Chạy thử trên máy (có máy chủ)
Cần Node.js 18+:
```
npx wrangler pages dev . --d1 DB=local-db --binding DEV_USER=ban@vidu.com
```
Mở http://localhost:8788. Dữ liệu lưu trong thư mục `.wrangler/` (đã nằm trong `.gitignore`).

Chạy `python -m http.server 5173` như trước vẫn được: khi không có máy chủ, app tự chỉ lưu trên máy.
