# Lịch họp TNG

App lịch họp nội bộ cho cán bộ quản lý TNG — 22 đơn vị, 9 phòng ngành dọc.

Nguồn dữ liệu gốc: file `HỆ THỐNG HỌP NỘI BỘ.xlsx`.

## Kiến trúc

- **Giao diện:** một tệp `index.html`, HTML/CSS/JavaScript thuần, không thư viện ngoài.
- **Kho dữ liệu:** Supabase PostgreSQL (region Singapore), bảng `lich_co_dinh`, `quy_dinh_hop`, `nhan_su`, `cuoc_hop`, `nhat_ky_doi_gio`.
- **Đăng nhập:** Supabase Auth. Phân quyền bằng Row Level Security trong cơ sở dữ liệu.
- **Hosting:** Vercel, tự triển khai mỗi khi nhánh `main` có thay đổi.

## Chìa khoá

Project URL và khoá anon **không nằm trong mã nguồn**. Người dùng nhập một lần ở màn thiết lập, app lưu trên máy họ. Khoá `service_role` không bao giờ được dùng ở đây.

## Bốn vai

| Vai | Thấy gì |
|---|---|
| `nguoi_du` | Ngày, Tuần |
| `chu_tri_don_vi` | Ngày, Tuần, Đơn vị |
| `lanh_dao` | Ngày, Tuần, Toàn công ty |
| `quan_tri` | tất cả |

Vai lấy từ cột `vai` của bảng `nhan_su`, gán tự động theo chức vụ.

## Hệ thống nhắc

`supabase/functions/gui-nhac/index.ts` — Edge Function gửi Web Push.

Mã hoá viết thẳng theo RFC 8291 (aes128gcm) và RFC 8292 (VAPID), không dùng thư
viện ngoài, vì gói `web-push` của Node không chạy trên Deno.

Ba biến bí mật đặt trong Edge Functions → Secrets: `VAPID_PUBLIC_KEY`,
`VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`. Khoá riêng không bao giờ nằm trong kho này.

Ba kiểu gọi: `{"loai":"sang"}` bản tin 6:00, `{"loai":"sap_toi"}` nhắc trước họp
30 phút, `{"loai":"thu"}` gửi thử.
