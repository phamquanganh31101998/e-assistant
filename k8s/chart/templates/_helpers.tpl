{{/* Nhãn chung. Gọi: include "app.labels" (dict "root" . "name" "api") */}}
{{- define "app.labels" -}}
{{ include "app.selector" . }}
app.kubernetes.io/managed-by: {{ .root.Release.Service }}
{{- end }}

{{/* Nhãn để Service và Deployment tìm pod. Không được đổi sau khi đã cài. */}}
{{- define "app.selector" -}}
app.kubernetes.io/name: {{ .name }}
app.kubernetes.io/instance: {{ .root.Release.Name }}
{{- end }}

{{- define "app.image" -}}
{{ .root.Values.image.registry }}/e-assistant-{{ .name }}:{{ required "Thiếu image.tag (sha-<commit>)" .root.Values.image.tag }}
{{- end }}

{{- define "app.containerSecurity" -}}
allowPrivilegeEscalation: false
capabilities: { drop: [ALL] }
{{- end }}

{{/* Biến môi trường chung của api và worker. $(TÊN) được Kubernetes thay bằng biến khai báo phía trên. */}}
{{- define "app.env" -}}
- name: POSTGRES_PASSWORD
  valueFrom: { secretKeyRef: { name: {{ .Values.secretName }}, key: POSTGRES_PASSWORD } }
- name: DATABASE_URL
  value: postgres://app:$(POSTGRES_PASSWORD)@postgres:5432/eassistant?sslmode=disable
- { name: REDIS_URL, value: "redis://redis:6379/0" }
- { name: QUEUE_NAME, value: corrections }
- { name: S3_BUCKET, value: submissions }
- { name: S3_REGION, value: us-east-1 }
- { name: LOG_LEVEL, value: {{ .Values.config.logLevel | quote }} }
{{- end }}

{{/* Chạy migration trước khi api hoặc worker khởi động. Nhiều pod cùng chạy cũng an toàn: migrate khoá database
trong lúc làm. Migration lỗi thì pod mới không lên, pod cũ vẫn phục vụ. */}}
{{- define "app.migrate" -}}
- name: migrate
  image: {{ .Values.migrate.image }}
  args:
    - -path=/migrations
    - -database=$(DATABASE_URL)
    - up
  env: {{- include "app.env" . | nindent 4 }}
  securityContext:
    {{- include "app.containerSecurity" . | nindent 4 }}
    readOnlyRootFilesystem: true
  volumeMounts:
    - { name: migrations, mountPath: /migrations, readOnly: true }
{{- end }}

{{- define "app.migrationsHash" -}}
{{ (.Files.Glob "migrations/*.sql").AsConfig | sha256sum }}
{{- end }}
