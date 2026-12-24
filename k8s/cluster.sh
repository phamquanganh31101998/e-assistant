#!/usr/bin/env bash
# Chạy app trên Kubernetes local (k3s trong Docker). Dùng: ./k8s/cluster.sh up|gitops|argocd|stop|clean
set -euo pipefail
cd "$(dirname "$0")/.."

CLUSTER="${K8S_CLUSTER:-e-assistant}"
PORT="${K8S_PORT:-8089}"
CONTEXT="k3d-$CLUSTER"
K3S_IMAGE=rancher/k3s:v1.37.4-k3s1
KEDA_VERSION=2.21.2
ARGOCD_CHART_VERSION=10.20.13

# Luôn chỉ rõ context, để không bao giờ chạy nhầm vào cluster khác trên máy.
kube() { kubectl --context "$CONTEXT" "$@"; }
# --force-conflicts: ai đã sửa tay trong cluster thì cấu hình trong repo vẫn thắng.
chart() { helm --kube-context "$CONTEXT" upgrade --install --force-conflicts "$@"; }

for tool in docker k3d helm kubectl; do
  command -v "$tool" >/dev/null || { echo "Thiếu $tool. Cài bằng: brew install k3d helm kubectl" >&2; exit 1; }
done

start_cluster() {
  if k3d cluster get "$CLUSTER" >/dev/null 2>&1; then
    k3d cluster start "$CLUSTER" --wait >/dev/null
  else
    echo "→ Tạo cluster $CLUSTER"
    # Chỉ mở cổng cho chính máy này.
    k3d cluster create "$CLUSTER" --image "$K3S_IMAGE" --api-port 127.0.0.1:random \
      --port "127.0.0.1:$PORT:80@loadbalancer" --wait
  fi
  kube wait --for=condition=Ready nodes --all --timeout=120s >/dev/null
}

install_keda() {
  echo "→ Cài KEDA (tự tăng giảm số worker)"
  chart keda keda --repo https://kedacore.github.io/charts --version "$KEDA_VERSION" \
    --namespace keda --create-namespace --wait --timeout 5m >/dev/null
}

# Tạo namespace và Secret. Mật khẩu đăng nhập lấy từ .env, mật khẩu Postgres sinh ngẫu nhiên một lần:
# database đã tạo thì không đổi được mật khẩu bằng cách đổi Secret.
prepare() {
  local ns="$1" pg
  kube create namespace "$ns" --dry-run=client -o yaml | kube apply -f - >/dev/null
  pg=$(kube -n "$ns" get secret e-assistant -o 'jsonpath={.data.POSTGRES_PASSWORD}' --ignore-not-found | base64 -d)
  # Truyền qua file tạm trong bộ nhớ, không để mật khẩu hiện trong danh sách tiến trình.
  kube -n "$ns" create secret generic e-assistant --dry-run=client -o yaml --from-env-file=<(
    sed -n '/^APP_PASSWORD=/p' .env | tail -1
    echo "POSTGRES_PASSWORD=${pg:-$(openssl rand -hex 16)}"
  ) | kube -n "$ns" apply --server-side --field-manager=cluster-sh -f - >/dev/null
}

up() {
  start_cluster
  install_keda
  prepare e-assistant-local

  echo "→ Build image từ code hiện tại"
  local name tag images=() pids=()
  for name in api worker web; do
    docker build -q --provenance=false -t "local/e-assistant-$name:build" "$name" >/dev/null &
    pids+=($!)
  done
  for pid in "${pids[@]}"; do wait "$pid"; done

  # Tag theo nội dung image: code không đổi thì pod giữ nguyên, code đổi thì Kubernetes thay pod mới.
  tag=$(docker image inspect -f '{{.Id}}' local/e-assistant-{api,worker,web}:build | openssl dgst -sha256 -r | cut -c1-12)
  for name in api worker web; do
    images+=("local/e-assistant-$name:$tag")
    docker tag "local/e-assistant-$name:build" "local/e-assistant-$name:$tag"
  done
  echo "→ Nạp image vào cluster"
  k3d image import --cluster "$CLUSTER" "${images[@]}" >/dev/null
  docker rmi "${images[@]}" >/dev/null # chỉ gỡ tag tạm, image vẫn còn ở tag "build"

  echo "→ Cài app bằng Helm"
  chart e-assistant k8s/chart -f k8s/values-local.yaml --set-string "image.tag=$tag" \
    --namespace e-assistant-local --wait --timeout 5m >/dev/null
  echo "Xong. Mở http://local.localhost:$PORT (mật khẩu: make password)"
}

gitops() {
  start_cluster
  install_keda
  prepare e-assistant-dev
  echo "→ Cài Argo CD"
  chart argocd argo-cd --repo https://argoproj.github.io/argo-helm --version "$ARGOCD_CHART_VERSION" \
    --namespace argocd --create-namespace -f k8s/argocd/values.yaml --wait --timeout 5m >/dev/null
  kube apply -f k8s/argocd/dev.yaml
  echo "Argo CD đang kéo nhánh main về. Vài phút nữa mở http://dev.localhost:$PORT, theo dõi bằng: make k8s-argocd"
}

argocd() {
  local port="${ARGOCD_PORT:-8091}"
  echo "Mở https://localhost:$port (chứng chỉ tự ký nên trình duyệt sẽ cảnh báo). Tài khoản admin, mật khẩu:"
  kube -n argocd get secret argocd-initial-admin-secret -o 'jsonpath={.data.password}' | base64 -d
  echo
  kube -n argocd port-forward svc/argocd-server "$port:443"
}

case "${1:-}" in
  up | gitops | argocd) "$1" ;;
  stop) k3d cluster stop "$CLUSTER" ;;
  clean) k3d cluster delete "$CLUSTER" ;;
  *) echo "Dùng: $0 up|gitops|argocd|stop|clean" >&2; exit 1 ;;
esac
