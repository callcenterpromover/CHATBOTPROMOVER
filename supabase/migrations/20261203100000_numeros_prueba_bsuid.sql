-- La lista de prueba acepta también el identificador de usuario de WhatsApp (BSUID, p. ej.
-- «CO.1000000000000001»): Meta lo envía en lugar del teléfono cuando la persona usa un nombre de usuario.
alter table public.numeros_prueba drop constraint if exists numeros_prueba_telefono_check;
alter table public.numeros_prueba add constraint numeros_prueba_telefono_check
  check (telefono ~ '^[0-9]{8,15}$' or telefono ~ '^[A-Z]{2}\.(ENT\.)?[A-Za-z0-9]{1,128}$');
