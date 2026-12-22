-- NALA: códigos QR de e-CF leídos en el navegador al subir el archivo (una entrada por QR: página + datos del timbre).
alter table public.nala_documents add column if not exists qr jsonb;
