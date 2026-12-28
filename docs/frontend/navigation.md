---
status: current
owner: nexogestao
last_reviewed: 2026-12-28
source_of_truth: true
supersedes:
---

# Navegação do app

## Onde cada regra fica

| Responsabilidade | Arquivo |
|---|---|
| Itens e grupos do menu | `apps/web/client/src/components/MainLayout.tsx` |
| Áreas com abas, ordem das abas, área ativa e migração da ordem salva | `apps/web/client/src/lib/navigation-areas.ts` |
| Permissão por rota (papel) | `apps/web/client/src/lib/mobile-navigation.ts` |
| Direito por rota (plano) | `apps/web/client/src/lib/commercial-route-access.ts` |
| Barra inferior e ordem do menu no celular | `apps/web/client/src/lib/mobile-tabs.ts` |
| Páginas na busca global | `apps/web/client/src/lib/search-destinations.ts` |

O menu lateral, o menu do celular e as abas internas leem as mesmas áreas. O `App.tsx` continua sendo a proteção de cada rota, e a API é a autoridade final.

## Áreas com abas

| Item do menu | Páginas, na ordem das abas | Antes |
|---|---|---|
| Agenda | `/appointments`, `/calendar` | 2 itens |
| Comercial | `/sales-orders`, `/inventory`, `/picking`, `/purchases`, `/commercial-insights`, `/fiscal` | 6 itens |
| Financeiro | `/finances`, `/financial-health`, `/financial-ledger` | 1 item |
| Conta e configurações | `/profile`, `/settings`, `/billing` | 3 itens |

- O item abre a primeira página que a pessoa pode acessar. Sem nenhuma, o item não aparece.
- As abas mostram só páginas permitidas pelo papel e pelo plano.
- Quem só tem o próprio perfil vê "Meu perfil", sem abas.
- O PDV (`/pos`) é um item direto e não faz parte de Comercial.
- Nenhuma rota mudou: links diretos, favoritos do navegador e notificações continuam válidos.

## Itens por perfil

| Perfil | Antes | Depois | Menu |
|---|---|---|---|
| ADMIN | 26 | 18 | Dashboard, Luma, Atividade, Clientes, Agenda, Ordens de Serviço, Orçamentos, Catálogo de serviços, WhatsApp, PDV, Comercial, Financeiro, Pessoas, Governança, Timeline, Auditoria, Cockpit operacional, Conta e configurações |
| MANAGER | 16 | 15 | Sem Comercial, Auditoria e Cockpit; "Meu perfil" no lugar de Conta |
| STAFF | 13 | 12 | Também sem Financeiro, Pessoas e Governança |
| VIEWER | 13 | 12 | Como STAFF, com Governança e sem PDV |
| CONTRACTOR | — | — | Portal próprio, sem este menu |

## Ordem salva no celular

A chave `nexo.menu.favorites.v1` foi mantida. Um item antigo que virou aba (por exemplo, `inventory`) passa a valer para a sua área (`commerce`), na posição em que aparecia primeiro.

## Como mudar

- Nova página em uma área: incluir em `NAVIGATION_AREAS`, na permissão por rota e na busca. O teste `navigation-areas.test.ts` cobra rota e busca.
- Não criar outra lista de rotas, de abas ou de permissões.
