import koffi from 'koffi';

export type WinProc = {
  pid: number;
  parentPid: number;
  name: string;
  cpuTimeMs: number;
  workingSetBytes: number;
};

type WinApi = {
  snapshot: () => Array<{ pid: number; parentPid: number; name: string; cpuTimeMs: number; workingSetBytes: number }>;
  memory: () => { totalPhys: number; availPhys: number; totalPageFile: number; availPageFile: number };
};

const TH32CS_SNAPPROCESS = 0x2;
const PROCESS_QUERY_LIMITED_INFORMATION = 0x1000;
const PROCESS_VM_READ = 0x0010;

let cached: WinApi | null = null;

function load(): WinApi {
  if (cached) return cached;
  const kernel32 = koffi.load('kernel32.dll');

  const PROCESSENTRY32W = koffi.struct('PROCESSENTRY32W', {
    dwSize: 'uint32',
    cntUsage: 'uint32',
    th32ProcessID: 'uint32',
    th32DefaultHeapID: 'uintptr_t',
    th32ModuleID: 'uint32',
    cntThreads: 'uint32',
    th32ParentProcessID: 'uint32',
    pcPriClassBase: 'int32',
    dwFlags: 'uint32',
    szExeFile: koffi.array('uint16', 260),
  });

  const PROCESS_MEMORY_COUNTERS = koffi.struct('PROCESS_MEMORY_COUNTERS', {
    cb: 'uint32',
    PageFaultCount: 'uint32',
    PeakWorkingSetSize: 'uint64',
    WorkingSetSize: 'uint64',
    QuotaPeakPagedPoolUsage: 'uint64',
    QuotaPagedPoolUsage: 'uint64',
    QuotaPeakNonPagedPoolUsage: 'uint64',
    QuotaNonPagedPoolUsage: 'uint64',
    PagefileUsage: 'uint64',
    PeakPagefileUsage: 'uint64',
  });

  const MEMORYSTATUSEX = koffi.struct('MEMORYSTATUSEX', {
    dwLength: 'uint32',
    dwMemoryLoad: 'uint32',
    ullTotalPhys: 'uint64',
    ullAvailPhys: 'uint64',
    ullTotalPageFile: 'uint64',
    ullAvailPageFile: 'uint64',
    ullTotalVirtual: 'uint64',
    ullAvailVirtual: 'uint64',
    ullAvailExtendedVirtual: 'uint64',
  });

  const CreateToolhelp32Snapshot = kernel32.func(
    'void * __stdcall CreateToolhelp32Snapshot(uint32 flags, uint32 pid)',
  );
  const Process32FirstW = kernel32.func(
    'bool __stdcall Process32FirstW(void *snapshot, _Inout_ PROCESSENTRY32W *entry)',
  );
  const Process32NextW = kernel32.func(
    'bool __stdcall Process32NextW(void *snapshot, _Inout_ PROCESSENTRY32W *entry)',
  );
  const CloseHandle = kernel32.func('bool __stdcall CloseHandle(void *handle)');
  const OpenProcess = kernel32.func('void * __stdcall OpenProcess(uint32 access, bool inherit, uint32 pid)');
  const GetProcessTimes = kernel32.func(
    'bool __stdcall GetProcessTimes(void *proc, _Out_ uint64 *creation, _Out_ uint64 *exit, _Out_ uint64 *kernel, _Out_ uint64 *user)',
  );
  const K32GetProcessMemoryInfo = kernel32.func(
    'bool __stdcall K32GetProcessMemoryInfo(void *proc, _Out_ PROCESS_MEMORY_COUNTERS *counters, uint32 cb)',
  );
  const GlobalMemoryStatusEx = kernel32.func('bool __stdcall GlobalMemoryStatusEx(_Inout_ MEMORYSTATUSEX *buf)');

  const decodeName = (units: ArrayLike<number>): string => {
    let out = '';
    for (let i = 0; i < units.length; i += 1) {
      const code = units[i];
      if (code === 0) break;
      out += String.fromCharCode(code);
    }
    return out;
  };

  const snapshot = (): WinProc[] => {
    const result: WinProc[] = [];
    const snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
    if (!snap) return result;
    try {
      const entry = { dwSize: koffi.sizeof(PROCESSENTRY32W) } as Record<string, unknown>;
      let ok = Process32FirstW(snap, entry);
      while (ok) {
        const pid = Number(entry.th32ProcessID);
        const parentPid = Number(entry.th32ParentProcessID);
        const name = decodeName(entry.szExeFile as ArrayLike<number>);
        let cpuTimeMs = 0;
        let workingSetBytes = 0;
        const handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_VM_READ, false, pid);
        if (handle) {
          try {
            const creation = [0];
            const exit = [0];
            const kernel = [0];
            const user = [0];
            if (GetProcessTimes(handle, creation, exit, kernel, user)) {
              cpuTimeMs = (Number(kernel[0]) + Number(user[0])) / 10000;
            }
            const counters = { cb: koffi.sizeof(PROCESS_MEMORY_COUNTERS) } as Record<string, unknown>;
            if (K32GetProcessMemoryInfo(handle, counters, koffi.sizeof(PROCESS_MEMORY_COUNTERS))) {
              workingSetBytes = Number(counters.WorkingSetSize);
            }
          } finally {
            CloseHandle(handle);
          }
        }
        result.push({ pid, parentPid, name, cpuTimeMs, workingSetBytes });
        ok = Process32NextW(snap, entry);
      }
    } finally {
      CloseHandle(snap);
    }
    return result;
  };

  const memory = () => {
    const buf = { dwLength: koffi.sizeof(MEMORYSTATUSEX) } as Record<string, unknown>;
    if (!GlobalMemoryStatusEx(buf)) return { totalPhys: 0, availPhys: 0, totalPageFile: 0, availPageFile: 0 };
    return {
      totalPhys: Number(buf.ullTotalPhys),
      availPhys: Number(buf.ullAvailPhys),
      totalPageFile: Number(buf.ullTotalPageFile),
      availPageFile: Number(buf.ullAvailPageFile),
    };
  };

  cached = { snapshot, memory };
  return cached;
}

export function winSnapshot(): WinProc[] {
  return load().snapshot();
}

export function winMemory(): { totalPhys: number; availPhys: number; totalPageFile: number; availPageFile: number } {
  return load().memory();
}
