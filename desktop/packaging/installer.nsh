; Désinstalleur NSIS de l'application de bureau (RT3-12) : retire l'entrée de lancement à
; l'ouverture de session posée par app.setLoginItemSettings (valeur « GestionStockBureau », voir
; src/autostart.ts). Pas lors d'une mise à jour (l'ancien désinstalleur est alors exécuté, puis
; l'application relancée réinscrit l'entrée selon le réglage de l'utilisateur).
!macro customUnInstall
  ${ifNot} ${isUpdated}
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "GestionStockBureau"
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run" "GestionStockBureau"
  ${endIf}
!macroend
