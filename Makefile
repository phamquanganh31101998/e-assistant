.DEFAULT_GOAL := help
COMPOSE := docker compose

.PHONY: monitor monitor-stop k8s-up k8s-gitops k8s-argocd k8s-stop k8s-clean help env up down restart logs ps phone password check e2e eval psql redis-cli queue-len migrate-down clean sizes

help: ## Liệt kê các lệnh
	@grep -E '^[a-zA-Z_-]+:.*?## ' $(MAKEFILE_LIST) | awk 'BEGIN {FS = ":.*?## "}; {printf "  \033[36m%-14s\033[0m %s\n", $$1, $$2}'

env: ## Tạo file .env (nếu chưa có) và mật khẩu đăng nhập
	@test -f .env || (cp .env.example .env && echo "Đã tạo .env")
	@grep -q '^APP_PASSWORD=.' .env || (printf '\nAPP_PASSWORD=%s\n' "$$(openssl rand -hex 8)" >> .env && echo "Đã tạo mật khẩu đăng nhập, xem bằng: make password")
	@sed -n 's/^APP_PASSWORD=//p' .env | tail -1 | grep -Eq '^[A-Za-z0-9_-]{12,}$$' || (echo "APP_PASSWORD trong .env phải có ít nhất 12 ký tự, chỉ gồm chữ không dấu, số, - và _. Sửa lại, hoặc xoá dòng đó để tạo tự động." >&2; exit 1)

up: env ## Build và chạy toàn bộ stack
	$(COMPOSE) up -d --build --wait

down: ## Dừng stack (giữ dữ liệu)
	$(COMPOSE) --profile monitoring down

restart: env ## Build lại và khởi động lại api + worker + web
	$(COMPOSE) up -d --build --wait api worker web

logs: ## Xem log (vd: make logs s=worker)
	$(COMPOSE) logs -f $(s)

ps: ## Trạng thái các container
	$(COMPOSE) ps

phone: ## In địa chỉ mở web app trên điện thoại (chung Wi-Fi)
	@echo "http://$$(ipconfig getifaddr en0 || ipconfig getifaddr en1):$$($(COMPOSE) port web 8080 | cut -d: -f2)"

password: env ## In mật khẩu đăng nhập
	@sed -n 's/^APP_PASSWORD=//p' .env | tail -1

check: ## Lint + typecheck + unit test, giống CI (chạy trước khi push)
	cd api && npm ci --silent && npm run lint && npm run typecheck && npm test
	cd web && npm ci --silent && npm run lint && npm run typecheck && npm test
	docker run --rm -v "$(CURDIR)/worker":/src -w /src -v e-assistant-gomod:/go/pkg/mod golangci/golangci-lint:v2.16.0 sh -c 'golangci-lint run && go test -race ./...'

e2e: ## Test end-to-end (vd: make e2e img=path/to/photo.jpg)
	./scripts/e2e.sh $(img)

eval: ## Kiểm tra AI thật có từ chối câu ngoài tiếng Anh không (tốn một ít tiền)
	docker run --rm --env-file .env -e RUN_EVAL=1 -v "$(CURDIR)/worker":/src -w /src -v e-assistant-gomod:/go/pkg/mod golang:1.27-alpine go test ./internal/ai -run TestScopeEval -v

psql: ## Mở psql vào database
	$(COMPOSE) exec postgres psql -U app -d eassistant

redis-cli: ## Mở redis-cli
	$(COMPOSE) exec redis redis-cli

queue-len: ## Số job đang chờ trong queue
	@$(COMPOSE) exec redis redis-cli LLEN corrections

migrate-down: ## Rollback 1 migration
	$(COMPOSE) run --rm migrate -path=/migrations -database="postgres://app:app@postgres:5432/eassistant?sslmode=disable" down 1

sizes: ## So sánh kích thước các image
	@docker images --format 'table {{.Repository}}:{{.Tag}}\t{{.Size}}' | grep -E 'REPOSITORY|e-assistant'

monitor: up ## Chạy app kèm giám sát: biểu đồ, log, trace, cảnh báo (Grafana)
	$(COMPOSE) --profile monitoring up -d --wait
	@echo "Mở http://localhost:$$($(COMPOSE) port grafana 3000 | cut -d: -f2)"

monitor-stop: ## Tắt phần giám sát, app vẫn chạy, số liệu cũ vẫn giữ
	$(COMPOSE) stop prometheus loki tempo alloy grafana

k8s-up: env ## Chạy code hiện tại trên Kubernetes local (cần k3d, helm, kubectl)
	@./k8s/cluster.sh up

k8s-gitops: env ## Cài Argo CD, tự chạy bản mới nhất của nhánh main
	@./k8s/cluster.sh gitops

k8s-argocd: ## Mở giao diện Argo CD (Ctrl+C để dừng)
	@./k8s/cluster.sh argocd

k8s-stop: ## Dừng cluster, giữ dữ liệu (chạy lại bằng make k8s-up)
	@./k8s/cluster.sh stop

k8s-clean: ## XOÁ cluster và toàn bộ dữ liệu trong đó
	@./k8s/cluster.sh clean

clean: ## Dừng stack và XOÁ toàn bộ dữ liệu (volumes)
	$(COMPOSE) --profile monitoring down -v --remove-orphans
