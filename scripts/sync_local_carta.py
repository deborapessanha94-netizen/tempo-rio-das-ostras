#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Sincroniza localmente qualquer Carta Sinótica da Marinha (C26...png, 00HMG/12HMG)
salva em C:\\Users\\debor\\Downloads\\previsao ou Downloads, atualiza a aba
Cartas Sinóticas do site e os cards 6K em Imagens Diárias, e envia para o GitHub Pages.
"""

import json
import subprocess
import sys
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
SCRIPTS_DIR = BASE_DIR / "scripts"
sys.path.insert(0, str(SCRIPTS_DIR))
sys.stdout.reconfigure(encoding="utf-8", errors="replace")

DIRTY_LOCAL_PRESERVE = [".gitignore", "package.json", "package-lock.json"]
SYNC_PATHS = [
    "data/marinha_avisos.json",
    "data/orla_condicoes.json",
    "data/tabua_mares.json",
    "data/imagens_diarias.json",
    "img/marinha/",
    "img/imagens_diarias/",
]


def _run(cmd, check=True):
    return subprocess.run(cmd, cwd=BASE_DIR, text=True, encoding="utf-8", errors="replace", check=check)


def _git_output(cmd):
    res = subprocess.run(cmd, cwd=BASE_DIR, capture_output=True, text=True, encoding="utf-8", errors="replace")
    return res.returncode, (res.stdout or "").strip(), (res.stderr or "").strip()


def main():
    force_cards = "--force" in sys.argv
    no_push = "--no-push" in sys.argv

    marinha_json_path = BASE_DIR / "data" / "marinha_avisos.json"
    old_file = ""
    if marinha_json_path.exists():
        try:
            old_data = json.loads(marinha_json_path.read_text(encoding="utf-8"))
            old_file = str((old_data.get("cartas_sinoticas_resumo") or {}).get("carta_atual_arquivo") or "")
        except Exception:
            pass

    print(">> [1/4] Verificando Downloads / Downloads\\previsao e atualizando Cartas Sinóticas...")
    import marinha_service as ms
    ms.build_orla_e_tabua_dataset()
    marinha_info = json.loads(marinha_json_path.read_text(encoding="utf-8")) if marinha_json_path.exists() else {}
    resumo = marinha_info.get("cartas_sinoticas_resumo") or {}
    new_file = str(resumo.get("carta_atual_arquivo") or "")
    new_hor = str(resumo.get("carta_atual_horario") or "")
    print(f"   Carta mais recente detectada: {new_file} ({new_hor}) | anterior: {old_file}")

    if new_file != old_file or force_cards:
        print(">> [2/4] Regerando cards 6K em Imagens Diárias com a carta atualizada...")
        _run([sys.executable, str(SCRIPTS_DIR / "publish_daily_images_site.py"), "--force", "--turno=auto"])
    else:
        print(">> [2/4] Carta ja estava sincronizada com o site (use --force para regerar cards 6K).")

    if no_push:
        print(">> [--no-push] Finalizado localmente sem envio ao GitHub.")
        return

    print(">> [3/4] Preparando commit apenas dos arquivos de cartas/imagens...")
    _run(["git", "add", *SYNC_PATHS])
    _, diff_st, _ = _git_output(["git", "diff", "--cached", "--name-only"])
    if not diff_st:
        print(">> Nenhuma alteração nova para publicar no GitHub Pages.")
        return

    commit_msg = f"chore(marinha): atualizar carta sinotica ({new_hor or new_file or 'local'}) e cards 6K"
    _run(["git", "commit", "-m", commit_msg])

    print(">> [4/4] Sincronizando com origin/main e publicando no GitHub Pages...")
    _, dirty_cfg, _ = _git_output(["git", "diff", "--name-only", "--", *DIRTY_LOCAL_PRESERVE])
    stashed = False
    if dirty_cfg:
        _run(["git", "stash", "push", "-m", "sync_local_carta_preserve", "--", *DIRTY_LOCAL_PRESERVE])
        stashed = True
    try:
        _run(["git", "pull", "--rebase", "-X", "theirs", "origin", "main"])
        _run(["git", "push", "origin", "main"])
        print(">> [SUCESSO] Carta Sinótica e cards 6K publicados no GitHub Pages!")
    finally:
        if stashed:
            _run(["git", "stash", "pop"], check=False)


if __name__ == "__main__":
    main()
