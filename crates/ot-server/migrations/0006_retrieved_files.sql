-- Un fichier retiré par tous ses destinataires reste un temps sur le relais
-- (OT_BLOB_KEEP), hors des quotas, pour être retéléchargé.

ALTER TABLE blobs ADD COLUMN retrieved_at INTEGER;
