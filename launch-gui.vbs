' ========================================================
' 女武神计划: 极限战术 (Project Valkyrie 3D) 全栈桌面引导器
' ========================================================
Option Explicit

Dim WshShell, fso, currentDir, http, port, url, edgePath, chromePath, browserPath

Set WshShell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
currentDir = fso.GetParentFolderName(WScript.ScriptFullName)
WshShell.CurrentDirectory = currentDir

port = "60123"
url = "http://127.0.0.1:" & port & "/"

' 1. 毫秒级探测端口服务是否在线
Function IsServiceReady(targetUrl)
    On Error Resume Next
    Dim req
    Set req = CreateObject("MSXML2.ServerXMLHTTP.6.0")
    req.setTimeouts 500, 500, 500, 500
    req.open "GET", targetUrl, False
    req.send
    If Err.Number = 0 And req.Status = 200 Then
        IsServiceReady = True
    Else
        IsServiceReady = False
    End If
    On Error GoTo 0
End Function

' 2. 若未就绪，使用 0 (完全隐藏黑框) 静默启动后台服务
If Not IsServiceReady(url) Then
    WshShell.Run "cmd /c npx vite preview --host 127.0.0.1 --port " & port, 0, False
    Dim attempts
    attempts = 0
    Do While attempts < 30
        WScript.Sleep 200
        If IsServiceReady(url) Then Exit Do
        attempts = attempts + 1
    Loop
End If

' 3. 寻找系统中的 Edge 或 Chrome 独立桌面应用启动模式
edgePath = "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
chromePath = "C:\Program Files\Google\Chrome\Application\chrome.exe"

If fso.FileExists(edgePath) Then
    browserPath = """" & edgePath & """ --app=" & url
ElseIf fso.FileExists(chromePath) Then
    browserPath = """" & chromePath & """ --app=" & url
Else
    browserPath = "explorer.exe " & url
End If

' 4. 唤出独立窗口模式应用并置顶
WshShell.Run browserPath, 1, False
