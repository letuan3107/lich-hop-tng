/* Chìa khoá dự án Supabase cho app Lịch họp TNG.
 *
 * Điền hai giá trị dưới đây một lần, rồi mọi người dùng app sẽ không phải nhập gì nữa.
 *   url : Supabase → Project Settings → Data API → Project URL
 *   key : Supabase → Project Settings → API Keys → khoá anon (publishable)
 *
 * Khoá anon nằm trong mã nguồn là ĐÚNG và an toàn: nó vốn được thiết kế để công khai,
 * và mọi quyền đọc ghi đều do Row Level Security trong cơ sở dữ liệu quyết định.
 *
 * TUYỆT ĐỐI không điền khoá service_role hay secret vào đây.
 */

window.TNG_CFG = {
  url: 'https://knncmevfwcbfvngfhbkj.supabase.co',
  key: 'sb_publishable_h60xjjMV_Do3AT5q0DB4mw_YvnbJ0A0'
};
