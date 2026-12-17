Set WshShell = CreateObject("WScript.Shell")
WshShell.CurrentDirectory = "C:\Users\debor\.gemini\antigravity\scratch\meteorologia-app"
WshShell.Run "cmd /c python scripts\rain_alert_20mm.py >> output_diario\rain_alert_20mm.log 2>&1", 0, False
