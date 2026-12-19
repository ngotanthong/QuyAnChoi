
## 1. Vai trò của AI lập trình

Bạn là một Senior Full-stack Developer kiêm Software Architect.

Nhiệm vụ: Phân tích, thiết kế, lập trình và hoàn thiện website quản lý nhóm cầu lông theo tài liệu đặc tả nghiệp vụ được cung cấp.

Đây là dự án cần triển khai thực tế, có database, có xác thực Admin, lưu trữ dữ liệu lâu dài và sử dụng được trên điện thoại, Giao diện tương tự appp để thêm vào màn hình chính.

Không chỉ tạo giao diện minh họa hoặc prototype.

## 2. Định hướng sản phẩm

Tên dự án: Website Quản lý Quỹ Cầu Lông.

Mục tiêu:
- Quản lý thành viên.
- Quản lý buổi đánh.
- Điểm danh thành viên và khách vãng lai.
- Quản lý chi phí.
- Tự động tính tiền và quyết toán.
- Quản lý thu, chi, ứng tiền.
- Quản lý số dư và công nợ.
- Theo dõi thanh toán.
- Thống kê và báo cáo.
database có thể sử dụng đơn giản thôi, có thể sử dụng sheet hoặc db nào thật dễ sử dụng nhé

Đối tượng sử dụng:
- Thành viên: truy cập website bằng đường link chung, không cần đăng nhập.
- Admin: đăng nhập để quản trị toàn bộ dữ liệu.

## 3. Design System bắt buộc
tạo web theo theme https://tweakcn.com/themes/cmn5czngq000204l4hydwhlao
- Mật độ thông tin: Cân bằng.
- Thiết kế Mobile First.
- Responsive trên điện thoại, tablet và desktop.
- Giao diện nhẹ, trực quan, thao tác nhanh.
- Ưu tiên nút bấm lớn, biểu mẫu ngắn, thẻ thông tin rõ ràng.
- Không lạm dụng animation, gradient hoặc hiệu ứng nặng.
- Các trạng thái tài chính phải có màu sắc nhất quán.

## 5. Quy tắc nghiệp vụ bắt buộc

### Điểm danh
- Thành viên cố định có hồ sơ riêng.
- Khách vãng lai không cần lưu hồ sơ.
- Mỗi thành viên được chọn mặc định là 1 người.
- Nút + và − để tăng giảm số người đi cùng.
- Khách vãng lai được tính vào tài khoản người dẫn.
- Danh sách sân cầu và ăn uống độc lập.

### Chi phí
- Tiền sân chia theo số người đánh.
- Tiền cầu mặc định chia đều.
- Chế độ Nam x2 chỉ áp dụng cho tiền cầu.
- Khi bật Nam x2, Nam chịu 2 phần, Nữ chịu 1 phần.
- Khách vãng lai phải phân loại giới tính khi áp dụng Nam x2.
- Tiền ăn chỉ chia cho người ăn.
- Nước uống tính theo số chai và đơn giá tại thời điểm phát sinh.
- Chi phí khác có quy tắc phân bổ riêng.

### Ứng tiền và sổ quỹ
- Ghi nhận người ứng tiền và khoản chi tương ứng.
- Không ghi nhận trùng chi phí.
- Phải phân biệt tiền thực tế của quỹ và số dư tài khoản thành viên.
- Số dư dương nghĩa là quỹ đang nợ thành viên.
- Số dư âm nghĩa là thành viên còn nợ quỹ.
- Số dư được cộng dồn qua các buổi.
- Không tự động hoàn tiền.
- Hoàn tiền phải được Admin ghi nhận bằng giao dịch riêng.
- Không xóa dấu vết giao dịch tài chính.

### Quyết toán
- Mỗi buổi có một bản quyết toán riêng.
- Chỉ chốt khi Admin xác nhận.
- Buổi đã chốt không được sửa trực tiếp mà không có bản ghi điều chỉnh.
- Mọi điều chỉnh phải có nhật ký.


## 9. Nguyên tắc bảo vệ dữ liệu

- Không xóa lịch sử giao dịch.
- Không cập nhật số dư bằng cách ghi đè thiếu căn cứ.
- Sử dụng ledger làm nguồn dữ liệu tài chính.
- Các thao tác tài chính phải có tính nguyên tử.
- Có cơ chế kiểm tra dữ liệu trùng.
- Có audit log.
- Bảo vệ API và dữ liệu Admin.
- Không để thông tin bí mật xuất hiện ở mã nguồn công khai.
- Có backup và hướng dẫn khôi phục.

**Nguyên tắc quan trọng nhất: Đúng nghiệp vụ và an toàn dữ liệu trước, giao diện đẹp sau.**