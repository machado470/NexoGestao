#!/usr/bin/env bash
# Atalho do banco de PRODUÇÃO: os comandos de sempre continuam iguais. O que cada um faz está em nexo-db.sh.
exec bash "$(dirname "$0")/nexo-db.sh" producao "$@"
