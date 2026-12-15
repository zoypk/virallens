CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE "user" (
  id text PRIMARY KEY,
  name text NOT NULL,
  email text NOT NULL UNIQUE,
  "emailVerified" boolean NOT NULL DEFAULT false,
  image text,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedAt" timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE session (
  id text PRIMARY KEY,
  "expiresAt" timestamptz NOT NULL,
  token text NOT NULL UNIQUE,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedAt" timestamptz NOT NULL,
  "ipAddress" text,
  "userAgent" text,
  "userId" text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE
);
CREATE INDEX session_user_id_idx ON session ("userId");

CREATE TABLE account (
  id text PRIMARY KEY,
  "accountId" text NOT NULL,
  "providerId" text NOT NULL,
  "userId" text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  "accessToken" text,
  "refreshToken" text,
  "idToken" text,
  "accessTokenExpiresAt" timestamptz,
  "refreshTokenExpiresAt" timestamptz,
  scope text,
  password text,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedAt" timestamptz NOT NULL
);
CREATE INDEX account_user ON account ("userId");

CREATE TABLE verification (
  id text PRIMARY KEY,
  identifier text NOT NULL,
  value text NOT NULL,
  "expiresAt" timestamptz NOT NULL,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedAt" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX verification_identifier ON verification (identifier);

CREATE TABLE user_libraries (
  user_id text PRIMARY KEY REFERENCES "user"(id) ON DELETE CASCADE,
  revision bigint NOT NULL DEFAULT 0 CHECK (revision >= 0)
);

CREATE TABLE documents (
  id uuid PRIMARY KEY,
  owner_id text NOT NULL REFERENCES user_libraries(user_id) ON DELETE CASCADE,
  display_name text NOT NULL CHECK (char_length(display_name) BETWEEN 1 AND 180),
  current_version int NOT NULL CHECK (current_version > 0),
  active_version_id uuid,
  status text NOT NULL CHECK (status IN ('processing', 'updating', 'ready', 'failed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, owner_id),
  CHECK ((status = 'ready') = (active_version_id IS NOT NULL))
);
CREATE INDEX documents_owner ON documents (owner_id, created_at DESC);

CREATE TABLE document_versions (
  id uuid PRIMARY KEY,
  owner_id text NOT NULL,
  document_id uuid NOT NULL,
  version int NOT NULL CHECK (version > 0),
  sha256 text NOT NULL CHECK (char_length(sha256) = 64),
  page_count int CHECK (page_count > 0),
  warnings jsonb NOT NULL DEFAULT '[]',
  embedding_model text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, owner_id),
  UNIQUE (id, owner_id, document_id),
  UNIQUE (id, owner_id, document_id, version),
  UNIQUE (document_id, owner_id, version),
  FOREIGN KEY (document_id, owner_id) REFERENCES documents(id, owner_id) ON DELETE CASCADE
);

ALTER TABLE documents ADD FOREIGN KEY (active_version_id, owner_id, id, current_version)
  REFERENCES document_versions(id, owner_id, document_id, version) DEFERRABLE INITIALLY DEFERRED;

CREATE TABLE document_blobs (
  version_id uuid PRIMARY KEY,
  owner_id text NOT NULL,
  bytes bytea NOT NULL,
  byte_length int NOT NULL CHECK (byte_length > 0 AND octet_length(bytes) = byte_length),
  FOREIGN KEY (version_id, owner_id) REFERENCES document_versions(id, owner_id) ON DELETE CASCADE
);
CREATE INDEX document_blobs_owner ON document_blobs (owner_id);

CREATE TABLE document_pages (
  version_id uuid NOT NULL,
  owner_id text NOT NULL,
  page int NOT NULL CHECK (page > 0),
  text text NOT NULL,
  layout jsonb NOT NULL DEFAULT '[]',
  PRIMARY KEY (version_id, page),
  UNIQUE (version_id, owner_id, page),
  FOREIGN KEY (version_id, owner_id) REFERENCES document_versions(id, owner_id) ON DELETE CASCADE
);

CREATE TABLE chunks (
  id uuid PRIMARY KEY,
  owner_id text NOT NULL,
  document_id uuid NOT NULL,
  version_id uuid NOT NULL,
  page int NOT NULL CHECK (page > 0),
  ordinal int NOT NULL CHECK (ordinal >= 0),
  text text NOT NULL CHECK (text <> ''),
  embedding vector(768),
  search tsvector GENERATED ALWAYS AS (to_tsvector('english', text)) STORED,
  UNIQUE (version_id, page, ordinal),
  UNIQUE (id, owner_id, version_id),
  FOREIGN KEY (version_id, owner_id, document_id) REFERENCES document_versions(id, owner_id, document_id) ON DELETE CASCADE,
  FOREIGN KEY (version_id, owner_id, page) REFERENCES document_pages(version_id, owner_id, page) ON DELETE CASCADE
);
CREATE INDEX chunks_owner_document ON chunks (owner_id, document_id, version_id);
CREATE INDEX chunks_search ON chunks USING gin (search);

CREATE TABLE ingestion_jobs (
  id uuid PRIMARY KEY,
  owner_id text NOT NULL,
  document_id uuid NOT NULL,
  version_id uuid NOT NULL UNIQUE,
  phase text NOT NULL DEFAULT 'queued' CHECK (phase IN (
    'queued', 'extracting', 'chunking', 'embedding', 'publishing', 'retry_wait', 'failed', 'cancelled', 'done'
  )),
  attempts int NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  lease_token uuid,
  lease_until timestamptz,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  pages_done int NOT NULL DEFAULT 0 CHECK (pages_done >= 0),
  total_pages int CHECK (total_pages >= 0),
  chunks_done int NOT NULL DEFAULT 0 CHECK (chunks_done >= 0),
  total_chunks int CHECK (total_chunks >= 0),
  error_code text,
  retryable boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (version_id, owner_id, document_id) REFERENCES document_versions(id, owner_id, document_id) ON DELETE CASCADE
);
CREATE INDEX ingestion_jobs_pending ON ingestion_jobs (next_attempt_at, created_at) WHERE phase NOT IN ('failed', 'cancelled', 'done');

CREATE TABLE conversations (
  id uuid PRIMARY KEY,
  owner_id text NOT NULL REFERENCES user_libraries(user_id) ON DELETE CASCADE,
  scope uuid[],
  title text NOT NULL DEFAULT 'New conversation' CHECK (char_length(title) <= 80),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, owner_id)
);
CREATE INDEX conversations_owner_updated ON conversations (owner_id, updated_at DESC, id DESC);

CREATE TABLE messages (
  id uuid PRIMARY KEY,
  conversation_id uuid NOT NULL,
  owner_id text NOT NULL,
  role text NOT NULL CHECK (role IN ('user', 'assistant')),
  text text,
  answer jsonb,
  client_request_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((role = 'user' AND text IS NOT NULL AND answer IS NULL) OR (role = 'assistant' AND text IS NULL AND answer IS NOT NULL)),
  UNIQUE (id, owner_id),
  UNIQUE (conversation_id, owner_id, client_request_id, role),
  FOREIGN KEY (conversation_id, owner_id) REFERENCES conversations(id, owner_id) ON DELETE CASCADE
);
CREATE INDEX messages_history ON messages (conversation_id, owner_id, created_at DESC);

CREATE TABLE message_sources (
  id uuid PRIMARY KEY,
  message_id uuid NOT NULL,
  owner_id text NOT NULL,
  chunk_id uuid NOT NULL,
  version_id uuid NOT NULL,
  quote_start int NOT NULL CHECK (quote_start > 0),
  quote_length int NOT NULL CHECK (quote_length > 0),
  FOREIGN KEY (message_id, owner_id) REFERENCES messages(id, owner_id) ON DELETE CASCADE,
  FOREIGN KEY (chunk_id, owner_id, version_id) REFERENCES chunks(id, owner_id, version_id) ON DELETE CASCADE
);
CREATE INDEX message_sources_message ON message_sources (message_id, owner_id);
CREATE INDEX message_sources_chunk ON message_sources (chunk_id, owner_id, version_id);
