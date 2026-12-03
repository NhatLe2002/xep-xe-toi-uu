# Xếp Xe Tối Ưu

Web app (PWA) chạy trên cả máy tính và điện thoại: chia đơn hàng cho các xe và xếp thứ tự giao sao cho **tổng chi phí thấp nhất**.

## Tính năng
- Đặt kho, thêm điểm giao bằng cách chạm bản đồ (OpenStreetMap) hoặc tìm địa chỉ; kéo ghim để chỉnh.
- Khai báo nhiều loại xe: tải trọng (kg), thể tích (m³), phí cố định/chuyến, chi phí/km, số xe, km tối đa/chuyến.
- Tối ưu: chọn số chuyến, loại xe cho từng chuyến, thứ tự giao. So sánh với phương án "mỗi đơn 1 chuyến".
- Mỗi chuyến có link **Dẫn đường Google Maps** và nút **Sao chép/Chia sẻ cho tài xế**.
- **Danh bạ điểm giao**: bấm ☆ ở một đơn để lưu, lần sau thêm nhanh bằng nút "+ Từ danh bạ" hoặc gõ tên vào ô tìm kiếm.
- **Lịch sử**: mỗi lần Tối ưu được lưu lại, mở lại được bất cứ lúc nào.
- Khi triển khai trên Cloudflare: đăng nhập bằng email, dữ liệu lưu trên máy chủ (D1) và dùng chung giữa điện thoại và máy tính; mất mạng vẫn dùng được, có mạng lại tự đồng bộ. Xem [DEPLOY.md](DEPLOY.md).
- Không có máy chủ (GitHub Pages, chạy file tĩnh): dữ liệu lưu trên thiết bị; menu ⋯ → Xuất/Nhập file `.json` để chuyển giữa máy tính và điện thoại.
- Cài lên màn hình chính điện thoại như app (cần chạy qua HTTPS).

## Chạy trên máy
```
python -m http.server 5173
```
Mở http://localhost:5173. Điện thoại cùng Wi-Fi: chạy `python -m http.server 5173 --bind 0.0.0.0` rồi mở `http://<IP-máy-tính>:5173`
(chế độ cài app/offline chỉ hoạt động khi có HTTPS — xem phần Triển khai).

## Triển khai (miễn phí, có HTTPS)
Khuyến nghị: **Cloudflare Pages + D1 + Access** để có đăng nhập và lưu dữ liệu trên máy chủ. Hướng dẫn từng bước: [DEPLOY.md](DEPLOY.md).

Chỉ cần bản tĩnh (dữ liệu trên từng máy): đẩy lên GitHub Pages hoặc kéo-thả thư mục lên Netlify Drop, không cần build.

## Kiểm thử
```
node tests/optimizer.test.js
```

## Thuật toán (js/optimizer.js)
Bài toán định tuyến xe có tải trọng, đội xe không đồng nhất (HFCVRP):
1. Khởi tạo Clarke-Wright Savings, chạy nhiều lần với nhiễu ngẫu nhiên.
2. Tìm kiếm cục bộ: 2-opt, chuyển điểm, đổi điểm giữa các chuyến.
3. Gán loại xe rẻ nhất còn trống cho từng chuyến; giữ lời giải tốt nhất trong thời gian cho phép.

Khoảng cách = đường chim bay × hệ số đường bộ (mặc định 1.35), không cần API key.

## Hướng phát triển
- Khoảng cách đường thực tế (OSRM / Google Distance Matrix).
- Khung giờ giao hàng, thời gian dỡ hàng, ca làm của tài xế.
- Nhập đơn từ Excel/CSV.
- Nhiều kho.
