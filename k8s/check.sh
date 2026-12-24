#!/usr/bin/env bash
# Kiểm tra chart mà không cần cluster: render từng môi trường rồi đối chiếu với schema của Kubernetes.
set -euo pipefail
cd "$(dirname "$0")/.."

for env in local dev; do
  echo "→ $env"
  docker run --rm -v "$PWD:/repo:ro" -w /repo/k8s alpine/helm:4.3.3 \
    template e-assistant chart -f "values-$env.yaml" --set image.tag=sha-test 2>/dev/null |
    docker run --rm -i ghcr.io/yannh/kubeconform:v0.8.0 -strict -summary -kubernetes-version 1.37.4 \
      -schema-location default \
      -schema-location 'https://raw.githubusercontent.com/datreeio/CRDs-catalog/main/{{.Group}}/{{.ResourceKind}}_{{.ResourceAPIVersion}}.json'
done

echo "→ Phiên bản image giống docker-compose.yml"
for image in postgres redis chrislusf/seaweedfs migrate/migrate; do
  compose=$(sed -n "s#^ *image: \($image:.*\)#\1#p" docker-compose.yml)
  chart=$(sed -n "s#^ *image: \($image:.*\)#\1#p" k8s/chart/values.yaml)
  [ "$compose" = "$chart" ] || { echo "  khác nhau: compose dùng $compose, chart dùng $chart" >&2; exit 1; }
done
