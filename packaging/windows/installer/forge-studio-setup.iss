; Forge Studio setup (Windows, Inno Setup 6.1 or later).
;
; A small installer: it does not carry Studio. It puts Python 3.13 in place for
; the current user when no supported Python (3.11-3.13) is installed, unpacks
; MinGit (Git for Windows' build for applications) into Studio's own folder,
; fetches Studio's `main` branch with it, runs what a first start would (Studio's
; Python environment, Torch included, and its helper models), and makes
; shortcuts, so Studio opens at once. From then on it is a Git install like any
; other: Start-Studio.bat starts it and updates stay the one-button Git update.
;
; No administrator rights: everything goes to the user's profile.
; Every download is pinned by SHA-256. Bump the four values below together.
;
; Built and tested on a fresh Windows machine by .github/workflows/installer.yml.

#define AppName "Forge Studio"
#define InstallerVersion "1.0.0"
#define RepoUrl "https://github.com/ToxicHost/sd-webui-forge-studio.git"
#define RepoPage "https://github.com/ToxicHost/sd-webui-forge-studio"
; The CI test builds with /DBranch=<branch under test>; a release build is main.
#ifndef Branch
  #define Branch "main"
#endif

#define PythonVersion "3.13.17"
#define PythonUrl "https://www.python.org/ftp/python/3.13.17/python-3.13.17-amd64.exe"
#define PythonSha256 "5da012101ba2e17113a9a1cd901e9ce1441086f2b7ecb5de06ec94163899a190"

#define MinGitUrl "https://github.com/git-for-windows/git/releases/download/v2.56.1.windows.1/MinGit-2.56.1-64-bit.zip"
#define MinGitSha256 "4a92850b6e917da4fd010669b614b55dccf5b0ec333a534cc4be4700dfefdafd"

[Setup]
AppId={{6C1F3B2E-5A47-4D2B-9E8A-0F4C7D2B9A31}
AppName={#AppName}
AppVersion={#InstallerVersion}
AppVerName={#AppName}
AppPublisher=ToxicHost and Moritz
AppPublisherURL={#RepoPage}
AppSupportURL={#RepoPage}
DefaultDirName={%USERPROFILE}\Forge-Studio
DisableProgramGroupPage=yes
DirExistsWarning=no
UsePreviousAppDir=yes
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
; tar.exe, used to unpack MinGit, ships with Windows 10 1803 and later.
MinVersion=10.0.17763
OutputBaseFilename=Forge-Studio-Setup
SetupIconFile=forge-studio.ico
UninstallDisplayIcon={app}\.installer\forge-studio.ico
UninstallFilesDir={app}\.installer\uninstall
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
SetupLogging=yes
CloseApplications=no

[Tasks]
Name: "desktopicon"; Description: "Create a desktop shortcut"

[Files]
Source: "forge-studio.ico"; DestDir: "{app}\.installer"; Flags: ignoreversion

[Icons]
Name: "{autoprograms}\{#AppName}"; Filename: "{app}\Start-Studio.bat"; WorkingDir: "{app}"; IconFilename: "{app}\.installer\forge-studio.ico"
Name: "{autodesktop}\{#AppName}"; Filename: "{app}\Start-Studio.bat"; WorkingDir: "{app}"; IconFilename: "{app}\.installer\forge-studio.ico"; Tasks: desktopicon

[Run]
Filename: "{app}\Start-Studio.bat"; WorkingDir: "{app}"; Description: "Start Forge Studio now"; Flags: postinstall nowait shellexec skipifsilent

[UninstallDelete]
Type: filesandordirs; Name: "{app}\.installer\git"
Type: files; Name: "{app}\.installer\install.log"

[Messages]
FinishedLabel=Forge Studio is installed and ready. It opens in your browser and asks where your models are.%n%nTo update later, use Settings > About > Check for Updates.

[Code]
var
  DownloadPage: TDownloadWizardPage;
  ProgressPage: TOutputProgressWizardPage;
  PythonExe: String;
  NeedPython: Boolean;
  SetupWarning: String;

function SetEnvironmentVariable(lpName, lpValue: String): BOOL;
  external 'SetEnvironmentVariableW@kernel32.dll stdcall';

{ ---- Python ------------------------------------------------------------- }

{ PEP 514: the registry entries the py launcher reads. 64-bit only. }
function PythonFromRegistry(RootKey: Integer; Version: String): String;
var
  Path: String;
begin
  Result := '';
  if RegQueryStringValue(RootKey, 'Software\Python\PythonCore\' + Version + '\InstallPath',
      'ExecutablePath', Path) and FileExists(Path) then
    Result := Path
  else if RegQueryStringValue(RootKey, 'Software\Python\PythonCore\' + Version + '\InstallPath',
      '', Path) and FileExists(AddBackslash(Path) + 'python.exe') then
    Result := AddBackslash(Path) + 'python.exe';
end;

{ The newest supported Python already installed (3.13, 3.12, 3.11), or ''. }
function FindPython(): String;
var
  Versions: array of String;
  I: Integer;
begin
  Result := '';
  SetArrayLength(Versions, 3);
  Versions[0] := '3.13';
  Versions[1] := '3.12';
  Versions[2] := '3.11';
  for I := 0 to GetArrayLength(Versions) - 1 do
  begin
    Result := PythonFromRegistry(HKEY_CURRENT_USER, Versions[I]);
    if Result <> '' then Exit;
    Result := PythonFromRegistry(HKEY_LOCAL_MACHINE, Versions[I]);
    if Result <> '' then Exit;
    { The usual per-user folder, in case the registry entry is missing. }
    Result := ExpandConstant('{localappdata}\Programs\Python\Python3') +
      Copy(Versions[I], 3, 2) + '\python.exe';
    if FileExists(Result) then Exit;
    Result := '';
  end;
end;

{ ---- helpers ------------------------------------------------------------ }

function LogPath(): String;
begin
  Result := ExpandConstant('{app}\.installer\install.log');
end;

{ Run a program hidden, its output appended to the install log. }
function RunLogged(Exe, Params, WorkDir, What: String): Boolean;
var
  Code: Integer;
  Command: String;
begin
  Log(What + ': ' + Exe + ' ' + Params);
  Command := '/S /C ""' + Exe + '" ' + Params + ' >> "' + LogPath() + '" 2>&1"';
  Result := Exec(ExpandConstant('{cmd}'), Command, WorkDir, SW_HIDE, ewWaitUntilTerminated, Code)
    and (Code = 0);
  if not Result then
    Log(What + ' failed, exit ' + IntToStr(Code));
end;

function GitExe(): String;
begin
  Result := ExpandConstant('{app}\.installer\git\cmd\git.exe');
end;

function IsDirEmpty(Dir: String): Boolean;
var
  FindRec: TFindRec;
begin
  Result := True;
  if FindFirst(AddBackslash(Dir) + '*', FindRec) then
  try
    repeat
      if (FindRec.Name <> '.') and (FindRec.Name <> '..') then
      begin
        Result := False;
        Exit;
      end;
    until not FindNext(FindRec);
  finally
    FindClose(FindRec);
  end;
end;

{ A folder that already holds Studio: install again over it (repair). }
function IsStudioFolder(Dir: String): Boolean;
begin
  Result := DirExists(AddBackslash(Dir) + '.git') and FileExists(AddBackslash(Dir) + 'Start-Studio.bat');
end;

{ Studio's venv is about 6 GB once Torch is in; pip needs room while it unpacks. }
function EnoughSpace(Dir: String): Boolean;
var
  Free, Total: Int64;
begin
  Result := True;
  if GetSpaceOnDisk64(AddBackslash(ExtractFileDrive(Dir)), Free, Total) then
    Result := Free >= Int64(10) * 1024 * 1024 * 1024;
end;

{ ---- wizard ------------------------------------------------------------- }

function OnDownloadProgress(const Url, FileName: String; const Progress, ProgressMax: Int64): Boolean;
begin
  Result := True;
end;

procedure InitializeWizard;
begin
  DownloadPage := CreateDownloadPage(SetupMessage(msgWizardPreparing), 'Downloading what Studio needs...', @OnDownloadProgress);
  ProgressPage := CreateOutputProgressPage('Setting up Forge Studio', 'This takes a minute or two.');
end;

function NextButtonClick(CurPageID: Integer): Boolean;
var
  Dir: String;
begin
  Result := True;
  if CurPageID = wpSelectDir then
  begin
    Dir := WizardDirValue();
    if (Length(Dir) > 80) then
    begin
      MsgBox('Please choose a shorter folder path (80 characters at most). Some of Studio''s files have long names.', mbError, MB_OK);
      Result := False;
    end
    else if DirExists(Dir) and not IsDirEmpty(Dir) and not IsStudioFolder(Dir) then
    begin
      MsgBox('That folder is not empty. Choose an empty folder, or a new one, for Studio.', mbError, MB_OK);
      Result := False;
    end
    else if not EnoughSpace(Dir) then
    begin
      MsgBox('Studio needs about 10 GB free on that drive (Python packages, Torch included). ' +
        'Free some space, or choose another drive.', mbError, MB_OK);
      Result := False;
    end;
  end
  else if CurPageID = wpReady then
  begin
    PythonExe := FindPython();
    NeedPython := PythonExe = '';
    DownloadPage.Clear;
    DownloadPage.Add('{#MinGitUrl}', 'mingit.zip', '{#MinGitSha256}');
    if NeedPython then
      DownloadPage.Add('{#PythonUrl}', 'python-setup.exe', '{#PythonSha256}');
    DownloadPage.Show;
    try
      try
        DownloadPage.Download;
      except
        if DownloadPage.AbortedByUser then
          Log('Download cancelled.')
        else
          { No line of [Code] may start with '#': the preprocessor reads it as a directive. }
          SuppressibleMsgBox('A download failed: ' + AddPeriod(GetExceptionMessage) + #13#10#13#10 +
            'Check your internet connection and run Setup again.', mbCriticalError, MB_OK, IDOK);
        Result := False;
      end;
    finally
      DownloadPage.Hide;
    end;
  end;
end;

{ Everything that changes the computer, before Inno copies its one file.
  A non-empty answer stops Setup with that message. }
function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  App, GitDir: String;
  ExitCode: Integer;
begin
  Result := '';
  App := ExpandConstant('{app}');
  GitDir := App + '\.installer\git';
  ForceDirectories(App + '\.installer');
  ProgressPage.Show;
  try
    { 1. Python, for this user only, when none is installed. }
    if NeedPython then
    begin
      ProgressPage.SetText('Installing Python {#PythonVersion} for your account...', '');
      ProgressPage.SetProgress(1, 5);
      if not Exec(ExpandConstant('{tmp}\python-setup.exe'),
          '/quiet InstallAllUsers=0 Include_launcher=1 InstallLauncherAllUsers=0 ' +
          'PrependPath=0 Include_test=0 Include_doc=0 Shortcuts=0 AssociateFiles=0',
          '', SW_HIDE, ewWaitUntilTerminated, ExitCode) or
          ((ExitCode <> 0) and (ExitCode <> 3010)) then
      begin
        Result := 'Python {#PythonVersion} could not be installed (exit ' + IntToStr(ExitCode) +
          '). Install Python 3.13 from python.org, then run this Setup again.';
        Exit;
      end;
      PythonExe := FindPython();
      if PythonExe = '' then
      begin
        Result := 'Python was installed but cannot be found. Restart Windows and run this Setup again.';
        Exit;
      end;
    end;
    Log('Python: ' + PythonExe);
    { Start-Studio.bat honours PYTHON while Studio has no environment yet;
      the start at the end of Setup inherits it. }
    SetEnvironmentVariable('PYTHON', PythonExe);

    { 2. Studio's own Git, inside Studio's folder. }
    ProgressPage.SetText('Unpacking Git for Studio...', '');
    ProgressPage.SetProgress(2, 5);
    if DirExists(GitDir) then
      DelTree(GitDir, True, True, True);
    ForceDirectories(GitDir);
    if not RunLogged(ExpandConstant('{sys}\tar.exe'), '-xf "' + ExpandConstant('{tmp}\mingit.zip') +
        '" -C "' + GitDir + '"', App, 'Unpack MinGit') or not FileExists(GitExe()) then
    begin
      Result := 'Git could not be unpacked. See ' + LogPath();
      Exit;
    end;

    { 3. Studio itself: main, shallow, tracking origin/main like a clone. }
    ProgressPage.SetText('Downloading Forge Studio...', '');
    ProgressPage.SetProgress(3, 5);
    if not IsStudioFolder(App) then
    begin
      if not RunLogged(GitExe(), 'init -b {#Branch} .', App, 'git init') or
         not RunLogged(GitExe(), 'remote add -t {#Branch} origin {#RepoUrl}', App, 'git remote') or
         { Windows line endings, as Git for Windows' own installer sets: cmd.exe
           can misread a batch file with Unix line endings. }
         not RunLogged(GitExe(), 'config core.autocrlf true', App, 'git config') or
         not RunLogged(GitExe(), 'fetch --depth 1 origin {#Branch}', App, 'git fetch') or
         not RunLogged(GitExe(), 'checkout -f -B {#Branch} --track origin/{#Branch}', App, 'git checkout') then
      begin
        Result := 'Studio could not be downloaded. Check your internet connection and run Setup again. Details: ' + LogPath();
        Exit;
      end;
    end
    else
      Log('Studio is already in this folder; keeping it.');

    { 4. What Start-Studio.bat would otherwise do on the first start: Studio's
         Python environment (Torch included) and its helper models. Not fatal:
         Start-Studio.bat checks and repairs both on every start. }
    ProgressPage.SetText('Installing Studio''s Python packages (about 3 GB, Torch included)...',
      'This takes 10 to 20 minutes, depending on your connection.');
    ProgressPage.SetProgress(4, 5);
    ProgressPage.ProgressBar.Style := npbstMarquee;
    if not RunLogged(PythonExe, 'scripts\bootstrap_environment.py', App, 'Studio packages') then
      SetupWarning := 'Setup could not finish installing Studio''s Python packages. ' +
        'Studio will try again when you start it.'
    else
    begin
      ProgressPage.SetText('Downloading Studio''s helper models (173 MB)...', '');
      if not RunLogged(App + '\venv\Scripts\python.exe', 'scripts\setup_assets.py', App, 'Helper models') then
        SetupWarning := 'Setup could not download Studio''s helper models. ' +
          'Studio will try again when you start it.';
    end;
    ProgressPage.ProgressBar.Style := npbstNormal;

    ProgressPage.SetProgress(5, 5);
  finally
    ProgressPage.Hide;
  end;
end;

procedure CurStepChanged(CurStep: TSetupStep);
begin
  if (CurStep = ssDone) and (SetupWarning <> '') then
    SuppressibleMsgBox(SetupWarning + #13#10#13#10 + 'Details: ' + LogPath(), mbInformation, MB_OK, IDOK);
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
begin
  if (CurUninstallStep = usPostUninstall) and not UninstallSilent() then
    MsgBox('The shortcuts and Studio''s copy of Git are removed.' + #13#10#13#10 +
      'Studio''s folder is left in place, with its settings, models and pictures:' + #13#10 +
      ExpandConstant('{app}') + #13#10 + ExpandConstant('{app}') + '-data' + #13#10#13#10 +
      'Delete those folders yourself if you no longer want them.', mbInformation, MB_OK);
end;
