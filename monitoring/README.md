# Giám sát

```bash
make monitor
```

Mở <http://localhost:3001> (Grafana, không cần đăng nhập, chỉ máy này mở được). Prometheus ở <http://localhost:9090>. Tốn thêm khoảng 700MB RAM; tắt bằng `make monitor-stop`.

## Mỗi công cụ làm gì

| Công cụ | Trả lời câu hỏi |
|---|---|
| Prometheus | Bao nhiêu, nhanh chậm ra sao? Lưu số đo 15 ngày và tính cảnh báo |
| Loki | Chuyện gì đã xảy ra? Lưu log 7 ngày, do Alloy gom từ các container |
| Tempo | Chậm ở bước nào? Lưu đường đi của từng bài: api → queue → worker → AI |
| Grafana | Một chỗ để xem cả ba |

## Khi có vấn đề

1. Nhìn hàng ô trên cùng của dashboard để biết phần nào hỏng.
2. Xuống khung **Log cảnh báo và lỗi**, mở dòng log ra, bấm **Xem trace**.
3. Trong trace, bước màu đỏ là bước lỗi, thanh dài nhất là bước chậm nhất.

Cảnh báo nằm trong [alerts.yml](alerts.yml), mỗi cảnh báo ghi sẵn lệnh cần chạy. Xem ở **Alerting** trong Grafana hoặc <http://localhost:9090/alerts>. Hiện cảnh báo chưa gửi tới điện thoại.

## Thử cho hiểu

| Làm | Quan sát |
|---|---|
| `make e2e` vài lần | Biểu đồ request, và một trace mới đi qua cả api lẫn worker |
| `docker compose stop worker`, rồi gửi bài | Bài đang chờ tăng, sau khoảng 1 phút cảnh báo `WorkerDown` bật |
| `docker compose start worker` | Hàng đợi về 0, cảnh báo tự tắt |
| Gõ `rate(http_request_duration_seconds_count[1m])` trong Prometheus | Bộ đếm chỉ tăng, `rate` đổi nó thành số request mỗi giây |
| Đổi một ngưỡng trong `alerts.yml` rồi chạy `./monitoring/check.sh` | Unit test cho cảnh báo báo lỗi |

`make e2e` dùng AI theo `.env`. Nếu đang đặt `AI_PROVIDER=openai` thì mỗi lần chạy tốn một ít tiền.
