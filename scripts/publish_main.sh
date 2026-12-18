#!/usr/bin/env bash
# Publica arquivos gerados na branch main com retry seguro.
#
# Uso:
#   bash scripts/publish_main.sh "mensagem do commit" caminho [caminho...]
#
# Somente os caminhos informados entram no commit. Se a main avançar entre o
# checkout e o push (outro workflow ou um push manual), o script descarta os
# arquivos gerados que ficaram fora do commit, integra a main atual e tenta
# publicar de novo. Se não conseguir depois de todas as tentativas, ele falha
# explicitamente em vez de terminar como se tivesse publicado.
set -euo pipefail

if [ "$#" -lt 2 ]; then
  echo "Uso: $0 \"mensagem do commit\" caminho [caminho...]" >&2
  exit 2
fi

commit_message="$1"
shift
max_attempts="${PUBLISH_MAX_ATTEMPTS:-5}"

git config user.name "github-actions[bot]"
git config user.email "github-actions[bot]@users.noreply.github.com"

git add -A -- "$@"
if git diff --cached --quiet; then
  echo "Nenhuma alteração para publicar."
  exit 0
fi

git commit -m "$commit_message"

attempt=1
while [ "$attempt" -le "$max_attempts" ]; do
  echo "Tentativa ${attempt}/${max_attempts} de publicar na main..."
  if git push origin HEAD:main; then
    echo "Publicado na main."
    exit 0
  fi

  if [ "$attempt" -eq "$max_attempts" ]; then
    break
  fi

  echo "Push recusado; a main provavelmente avançou. Integrando a main atual antes de tentar de novo..."
  # O commit já está salvo. Limpar o restante da árvore (gerados fora da lista
  # de publicação) evita que arquivos soltos quebrem o rebase/merge. O runner
  # do GitHub Actions é descartável e as etapas seguintes regeneram o que
  # precisarem.
  git reset --hard HEAD
  git clean -fdx

  if ! git fetch origin main; then
    echo "Falha ao buscar a main atual; tentando de novo em instantes..." >&2
    sleep $((attempt * 2))
    attempt=$((attempt + 1))
    continue
  fi

  # No rebase, "-X theirs" favorece o commit gerado nesta execução nos
  # arquivos em conflito; no merge de fallback, esse mesmo lado é o "ours".
  if ! git rebase origin/main -X theirs; then
    echo "Rebase não resolveu a integração; tentando merge como fallback..."
    git rebase --abort || true
    git reset --hard HEAD
    git clean -fdx
    if ! git merge -X ours --no-edit origin/main; then
      git merge --abort || true
      echo "::error::Não foi possível integrar a main atual para publicar as alterações geradas." >&2
      exit 1
    fi
  fi

  sleep $((attempt * 2))
  attempt=$((attempt + 1))
done

echo "::error::Não foi possível publicar na main após ${max_attempts} tentativas." >&2
exit 1
