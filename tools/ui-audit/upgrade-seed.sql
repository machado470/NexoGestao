-- F2 · Lote 12.1 — dados de uma instalação anterior (esquema da main), para conferir a atualização com as migrações da PR.
INSERT INTO "Organization" (id, name, slug) VALUES ('00000000-0000-4000-8000-000000000001', 'Instalação anterior', 'instalacao-anterior');
INSERT INTO "User" (id, email, role, "orgId", active, "updatedAt") VALUES
  ('00000000-0000-4000-8000-000000000010', 'admin@anterior.invalid', 'ADMIN', '00000000-0000-4000-8000-000000000001', true, now()),
  ('00000000-0000-4000-8000-000000000011', 'operador@anterior.invalid', 'STAFF', '00000000-0000-4000-8000-000000000001', true, now());
INSERT INTO "Person" (id, name, role, "orgId", "userId", "updatedAt") VALUES
  ('00000000-0000-4000-8000-000000000020', 'Administradora', 'ADMIN', '00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000010', now()),
  ('00000000-0000-4000-8000-000000000021', 'Operador', 'STAFF', '00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000011', now());
-- Cadastros antigos: CPF que não passa na conferência atual, telefone com máscara, cliente inativo.
INSERT INTO "Customer" (id, "orgId", name, phone, "cpfCnpj", active, "updatedAt") VALUES
  ('00000000-0000-4000-8000-000000000030', '00000000-0000-4000-8000-000000000001', 'Cliente antigo', '11999990000', '12345678901', true, now()),
  ('00000000-0000-4000-8000-000000000031', '00000000-0000-4000-8000-000000000001', 'Cliente com máscara', '(11) 3000-1000', NULL, true, now()),
  ('00000000-0000-4000-8000-000000000032', '00000000-0000-4000-8000-000000000001', 'Cliente inativo', '11988887777', NULL, false, now());
INSERT INTO "Charge" (id, "orgId", "customerId", "amountCents", "dueDate", "updatedAt") VALUES
  ('00000000-0000-4000-8000-000000000040', '00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000030', 15000, now() + interval '5 days', now());
