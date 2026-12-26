#!/usr/bin/env bash
# Pose les tâches automatiques du projet (minuteurs systemd domdepannage-*). Rejouable, lancé par installer.sh.
. "$(dirname "$0")/commun.sh"
S="${SYSTEMD_DOSSIER:-/etc/systemd/system}"
command -v systemctl >/dev/null || erreur "systemd est absent de cette machine."
poser() { # nom, description, moment, commande
  printf '[Unit]\nDescription=DomDépannage : %s\nAfter=docker.service\n\n[Service]\nType=oneshot\nEnvironment=HOME=/root\nExecStart=%s\nNice=10\nIOSchedulingClass=idle\n' "$2" "$4" > "$S/domdepannage-$1.service"
  printf '[Unit]\nDescription=DomDépannage : %s\n\n[Timer]\nOnCalendar=%s\nPersistent=true\n\n[Install]\nWantedBy=timers.target\n' "$2" "$3" > "$S/domdepannage-$1.timer"
}
poser sauvegarde "sauvegarde chiffrée" "*-*-* 03:20:00 America/Martinique" "$ICI/sauvegarder.sh"
poser essai-restauration "essai de restauration" "Sun *-*-* 04:20:00 America/Martinique" "$ICI/restaurer.sh"
poser surveillance "surveillance" "*:0/5" "$ICI/surveiller.sh"
poser commissions "commissions et frais artisans" "*:0/5" "$ICI/commissions.sh"
systemctl daemon-reload
systemctl enable --now domdepannage-sauvegarde.timer domdepannage-essai-restauration.timer domdepannage-surveillance.timer domdepannage-commissions.timer
echo "✓ Tâches automatiques : sauvegarde chaque nuit, essai de restauration chaque dimanche, surveillance toutes les 5 minutes"
