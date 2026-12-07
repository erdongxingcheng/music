// 极简 7za wrapper：调用同目录下的 7za.bin.exe（真实 7za），
// 并在命令行后追加 -xr!*.dylib 排除 macOS 符号链接条目，
// 以解决 Windows 普通权限下无法创建符号链接导致 electron-builder 打包失败的问题。
#include <windows.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

int main(int argc, char** argv) {
    char self[MAX_PATH];
    GetModuleFileNameA(NULL, self, MAX_PATH);
    char* p = strrchr(self, '\\');
    if (p) strcpy(p + 1, "7za.bin.exe");
    else strcpy(self, "7za.bin.exe");

    size_t cap = 65536;
    char* cmd = (char*)malloc(cap);
    if (!cmd) return 1;
    cmd[0] = '\0';
    strcat(cmd, "\"");
    strcat(cmd, self);
    strcat(cmd, "\"");
    for (int i = 1; i < argc; i++) {
        strcat(cmd, " \"");
        strcat(cmd, argv[i]);
        strcat(cmd, "\"");
    }
    strcat(cmd, " -xr!*.dylib");

    STARTUPINFOA si;
    PROCESS_INFORMATION pi;
    ZeroMemory(&si, sizeof(si));
    si.cb = sizeof(si);
    ZeroMemory(&pi, sizeof(pi));

    char* cmdline = _strdup(cmd);
    BOOL ok = CreateProcessA(NULL, cmdline, NULL, NULL, TRUE, 0, NULL, NULL, &si, &pi);
    free(cmdline);
    free(cmd);
    if (!ok) {
        fprintf(stderr, "7za wrapper: 无法启动 7za.bin.exe\n");
        return 1;
    }
    WaitForSingleObject(pi.hProcess, INFINITE);
    DWORD exitCode = 0;
    GetExitCodeProcess(pi.hProcess, &exitCode);
    CloseHandle(pi.hProcess);
    CloseHandle(pi.hThread);
    return (int)exitCode;
}
