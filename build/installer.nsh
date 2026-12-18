; A page of the installer's own: whether MinerU is to be installed as well. Not ticked unless the reader
; ticks it. The installer only leaves word of it; the app does the installing at its first start, where it
; can be watched, called off and tried again.
!ifndef BUILD_UNINSTALLER
  !include nsDialogs.nsh
  !include LogicLib.nsh
  !include WinMessages.nsh

  Var MinerUCheck
  Var MinerUWanted

  !macro customPageAfterChangeDir
    Page custom MinerUPageCreate MinerUPageLeave
  !macroend

  Function MinerUPageCreate
    ; The page's heading, set by hand: this file is read before the installer's own pages are.
    GetDlgItem $0 $HWNDPARENT 1037
    SendMessage $0 ${WM_SETTEXT} 0 "STR:MinerU"
    GetDlgItem $0 $HWNDPARENT 1038
    SendMessage $0 ${WM_SETTEXT} 0 "STR:Optional / 可选"
    nsDialogs::Create 1018
    Pop $0
    ${NSD_CreateLabel} 0 0 100% 60u "Digital Tutor can translate a PDF in place. For that it needs MinerU to find where the text is: either MinerU's cloud service, or a MinerU on this computer.$\r$\n$\r$\n翻译课件需要先由 MinerU 找出文字的位置：可以用 MinerU 的云端服务，也可以用装在这台电脑上的 MinerU。"
    Pop $0
    ${NSD_CreateCheckbox} 0 68u 100% 24u "Install MinerU on this computer when Digital Tutor first starts (downloads about 2.6 GB)$\r$\n首次启动 Digital Tutor 时在这台电脑上安装 MinerU（下载约 2.6 GB）"
    Pop $MinerUCheck
    ${If} $MinerUWanted == 1
      ${NSD_Check} $MinerUCheck
    ${EndIf}
    nsDialogs::Show
  FunctionEnd

  Function MinerUPageLeave
    ${NSD_GetState} $MinerUCheck $MinerUWanted
  FunctionEnd

  !macro customInstall
    ${If} $MinerUWanted == 1
      FileOpen $0 "$INSTDIR\resources\install-mineru" w
      FileClose $0
    ${EndIf}
  !macroend
!endif
