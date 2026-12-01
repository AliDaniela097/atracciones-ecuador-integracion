-- Webhooks: suscripciones de los dueños (operadores) y cada entrega de evento a cada suscripción.
-- El despachador (cada 15 s) crea una entrega por evento y suscripción, la envía y, si falla, reintenta a 1 min, 5 min, 30 min, 2 h y 6 h;
-- después de ese último intento la entrega queda MUERTA (se puede reintentar a mano desde el panel).
CREATE TABLE IF NOT EXISTS webhook_suscripcion (
    whs_id            BIGINT       GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    ope_id            BIGINT       NOT NULL REFERENCES operador (ope_id) ON DELETE CASCADE,
    whs_url           VARCHAR(500) NOT NULL,
    whs_secreto       VARCHAR(80)  NOT NULL,
    whs_eventos       TEXT[]       NOT NULL,
    whs_activa        BOOLEAN      NOT NULL DEFAULT TRUE,
    whs_creado_en     TIMESTAMPTZ  NOT NULL DEFAULT now(),
    whs_ultimo_evt_id BIGINT       NOT NULL DEFAULT 0      -- eventos con id mayor aún no se han convertido en entregas
);
CREATE INDEX IF NOT EXISTS ix_whs_ope ON webhook_suscripcion (ope_id);

CREATE TABLE IF NOT EXISTS webhook_entrega (
    whe_id              BIGINT       GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    whs_id              BIGINT       NOT NULL REFERENCES webhook_suscripcion (whs_id) ON DELETE CASCADE,
    evt_id              BIGINT       NOT NULL REFERENCES outbox_evento (evt_id) ON DELETE CASCADE,
    whe_estado          VARCHAR(10)  NOT NULL DEFAULT 'PENDIENTE' CHECK (whe_estado IN ('PENDIENTE','ENTREGADA','MUERTA')),
    whe_intentos        SMALLINT     NOT NULL DEFAULT 0,
    whe_proximo_intento TIMESTAMPTZ  NOT NULL DEFAULT now(),
    whe_ultimo_intento  TIMESTAMPTZ,
    whe_ultimo_codigo   INTEGER,
    whe_ultimo_error    VARCHAR(300),
    whe_creado_en       TIMESTAMPTZ  NOT NULL DEFAULT now(),
    whe_entregado_en    TIMESTAMPTZ,
    UNIQUE (whs_id, evt_id)
);
CREATE INDEX IF NOT EXISTS ix_whe_pendientes ON webhook_entrega (whe_proximo_intento) WHERE whe_estado = 'PENDIENTE';
