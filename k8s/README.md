# Chạy trên Kubernetes

Cluster local là [k3s](https://k3s.io) chạy trong Docker qua [k3d](https://k3d.io), không tốn tiền và xoá đi làm lại thoải mái. Dữ liệu ở đây tách riêng với `make up`.

## Chuẩn bị

```bash
brew install k3d helm kubectl
```

Nên để Docker Desktop ít nhất 6GB RAM: cluster với cả hai môi trường và Argo CD dùng khoảng 2,7GB.

## Hai môi trường

| | `make k8s-up` | `make k8s-gitops` |
|---|---|---|
| Chạy gì | Code đang sửa trên máy | Bản mới nhất của nhánh `main` |
| Ai cài | Bạn, bằng Helm | Argo CD, tự động sau mỗi lần merge |
| Namespace | `e-assistant-local` | `e-assistant-dev` |
| Địa chỉ | <http://local.localhost:8089> | <http://dev.localhost:8089> |

Cả hai dùng AI mock nên không tốn tiền. Mật khẩu đăng nhập là `make password`. Nếu trình duyệt không mở được `*.localhost` thì dùng Chrome hoặc Firefox.

`make k8s-stop` dừng cluster và giữ dữ liệu. `make k8s-clean` xoá hết.

## Có gì trong cluster

```
Ingress (Traefik) ──► web ──► api ──► postgres, redis, storage   (StatefulSet, mỗi cái một ổ đĩa)
                                        ▲
                             worker ────┘  KEDA giữ 1–4 pod theo số job trong Redis
```

- **Migration** chạy trong init container của api và worker. Migration lỗi thì pod mới không lên, pod cũ vẫn phục vụ.
- **NetworkPolicy** chỉ cho web gọi api, và chỉ cho api với worker gọi nơi lưu dữ liệu.
- **Secret** do [cluster.sh](cluster.sh) tạo từ `.env`, không nằm trong git. Mật khẩu Postgres sinh ngẫu nhiên lần đầu.
- **Argo CD** lấy chart và image theo đúng commit trên `main` ([argocd/dev.yaml](argocd/dev.yaml)). Vừa merge xong, pod mới báo `ImagePullBackOff` vài phút là bình thường: CI chưa push xong image, và pod cũ vẫn chạy.

## Thử cho hiểu

Các lệnh dưới dùng môi trường local. Đặt sẵn cho gọn:

```bash
kubectl config use-context k3d-e-assistant
kubectl config set-context --current --namespace e-assistant-local
```

| Thử | Lệnh | Sẽ thấy |
|---|---|---|
| Xem mọi thứ | `kubectl get pods,svc,ingress,pvc` | |
| Xoá một pod | `kubectl delete pod -l app.kubernetes.io/name=web` | Pod mới tự được tạo |
| Deploy bản hỏng | `kubectl set image deploy/web web=khong-ton-tai:x` | Pod mới lỗi, web vẫn mở được. Quay lại: `kubectl rollout undo deploy/web` |
| Tự tăng worker | Gửi nhiều bài một lúc, chạy `kubectl get hpa,pods -w` | Worker tăng tới 4, hết việc thì về 1 |
| Sửa tay khi có GitOps | `kubectl -n e-assistant-dev scale deploy/web --replicas=3` | Argo CD đưa về 1 sau vài giây |
| Tìm nguyên nhân lỗi | `kubectl describe pod <tên>`, `kubectl logs <tên>` | |

## Giới hạn

- Quay về commit cũ hơn migration mới nhất thì init container báo lỗi, vì bản cũ không có file của migration đó. Cần chạy migration `down` trước.
- Postgres, Redis và storage chỉ có một bản, chưa sao lưu. Đủ để học, chưa đủ cho dữ liệu thật.
- Chưa có môi trường prod và Sealed Secrets: làm khi có server thật, vì cluster local xoá đi là mất khoá giải mã.
- Phiên bản Postgres, Redis, SeaweedFS và migrate phải khớp `docker-compose.yml`; [check.sh](check.sh) kiểm tra trong CI.
