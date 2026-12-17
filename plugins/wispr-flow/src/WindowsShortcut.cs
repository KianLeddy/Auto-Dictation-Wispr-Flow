using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.Runtime.InteropServices;
using System.Threading;

// Builds with the Windows .NET Framework C# compiler. Invoked once per click.
internal static class WindowsShortcut
{
    private static readonly ushort[] DefaultKeys = new ushort[] { 0xA2, 0x5B, 0x20 };
    private static readonly int[] StandardHeldKeys = new int[] { 0x0D, 0x10, 0x11, 0x12, 0x5B, 0x5C, 0x20 };

    [StructLayout(LayoutKind.Sequential)]
    private struct MouseInput
    {
        public int X, Y;
        public uint Data, Flags, Time;
        public UIntPtr ExtraInfo;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct KeyboardInput
    {
        public ushort Key, Scan;
        public uint Flags, Time;
        public UIntPtr ExtraInfo;
    }

    [StructLayout(LayoutKind.Explicit)]
    private struct InputData
    {
        [FieldOffset(0)] public KeyboardInput Keyboard;
        [FieldOffset(0)] public MouseInput Mouse;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct Input
    {
        public uint Type;
        public InputData Data;
    }

    [DllImport("user32.dll")] private static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr window, out uint processId);
    [DllImport("user32.dll")] private static extern short GetAsyncKeyState(int key);
    [DllImport("user32.dll")] private static extern uint MapVirtualKey(uint code, uint kind);
    [DllImport("user32.dll", SetLastError = true)]
    private static extern uint SendInput(uint count, Input[] inputs, int size);

    private static bool IsExtendedKey(ushort vk)
    {
        return (vk >= 0x21 && vk <= 0x28)
            || vk == 0x2C
            || vk == 0x2D
            || vk == 0x2E
            || (vk >= 0x5B && vk <= 0x5D)
            || vk == 0x6F
            || vk == 0x90
            || vk == 0xA3
            || vk == 0xA5
            || (vk >= 0xA6 && vk <= 0xB7);
    }

    private static Input Key(ushort vk, bool release)
    {
        Input input = new Input();
        input.Type = 1;
        input.Data.Keyboard.Key = vk;
        input.Data.Keyboard.Scan = (ushort)MapVirtualKey(vk, 0);
        input.Data.Keyboard.Flags = (release ? 2u : 0u) | (IsExtendedKey(vk) ? 1u : 0u);
        return input;
    }

    private static bool ParseKeys(string csv, out ushort[] keys)
    {
        keys = null;
        if (String.IsNullOrEmpty(csv)) return false;
        string[] parts = csv.Split(',');
        if (parts.Length < 1 || parts.Length > 5) return false;
        ushort[] parsed = new ushort[parts.Length];
        HashSet<ushort> seen = new HashSet<ushort>();
        for (int i = 0; i < parts.Length; i++)
        {
            string token = parts[i];
            if (token.Length == 0) return false;
            for (int j = 0; j < token.Length; j++)
                if (token[j] < '0' || token[j] > '9') return false;
            int value;
            if (!Int32.TryParse(token, NumberStyles.None, CultureInfo.InvariantCulture, out value))
                return false;
            if (value < 7 || value > 254) return false;
            ushort vk = (ushort)value;
            if (!seen.Add(vk)) return false;
            parsed[i] = vk;
        }
        keys = parsed;
        return true;
    }

    private static bool IsWisprRunning()
    {
        Process[] processes = Process.GetProcessesByName("Wispr Flow");
        try
        {
            return processes.Length > 0;
        }
        finally
        {
            for (int i = 0; i < processes.Length; i++)
                processes[i].Dispose();
        }
    }

    private static int Fail(string message, int code = 1)
    {
        Console.Error.WriteLine(message);
        return code;
    }

    public static int Main(string[] args)
    {
        try
        {
            int size = Marshal.SizeOf(typeof(Input));
            if (size != (IntPtr.Size == 8 ? 40 : 28))
                return Fail("Windows keyboard input layout is unsupported.");

            string mode = null;
            string keysArg = null;
            for (int i = 0; i < args.Length; i++)
            {
                string arg = args[i];
                if (arg == "--probe" || arg == "--check" || arg == "--toggle")
                {
                    if (mode != null)
                        return Fail("Use --probe, --check, or --toggle (optionally with --keys <csv>).");
                    mode = arg;
                }
                else if (arg == "--keys")
                {
                    if (keysArg != null || i + 1 >= args.Length)
                        return Fail("Invalid --keys argument.");
                    keysArg = args[++i];
                }
                else
                {
                    return Fail("Use --probe, --check, or --toggle (optionally with --keys <csv>).");
                }
            }

            if (mode == null)
                return Fail("Use --probe, --check, or --toggle (optionally with --keys <csv>).");

            if (mode == "--probe")
            {
                if (keysArg != null)
                    return Fail("--probe does not accept --keys.");
                if (!IsWisprRunning())
                    return Fail("Open Wispr Flow for Windows, then try again.", 10);
                return 0;
            }

            ushort[] keys = DefaultKeys;
            if (keysArg != null && !ParseKeys(keysArg, out keys))
                return Fail("Invalid --keys value. Provide 1 to 5 unique virtual-key codes between 7 and 254.");

            if (!IsWisprRunning())
                return Fail("Open Wispr Flow for Windows, then try again.", 10);

            uint pid;
            IntPtr window = GetForegroundWindow();
            GetWindowThreadProcessId(window, out pid);
            if (pid == 0)
                return Fail("Focus the LearnHarness window, then try again.", 12);
            string foregroundName;
            try
            {
                using (Process fg = Process.GetProcessById((int)pid))
                    foregroundName = fg.ProcessName;
            }
            catch (ArgumentException)
            {
                return Fail("Focus the LearnHarness window, then try again.", 12);
            }
            catch (InvalidOperationException)
            {
                return Fail("Focus the LearnHarness window, then try again.", 12);
            }
            if (!String.Equals(foregroundName, "LearnHarness", StringComparison.OrdinalIgnoreCase))
                return Fail("Focus the LearnHarness window, then try again.", 12);

            // Pressing Enter to submit fires keydown while Enter is still physically held.
            // Wait briefly for Enter to release so Wispr does not see Enter + shortcut.
            if (mode == "--toggle")
            {
                for (int waited = 0; waited < 300 && (GetAsyncKeyState(0x0D) & 0x8000) != 0; waited += 15)
                    Thread.Sleep(15);
            }

            // Do not release a key the user is physically holding.
            HashSet<int> heldCheck = new HashSet<int>(StandardHeldKeys);
            for (int i = 0; i < keys.Length; i++)
                heldCheck.Add(keys[i]);
            foreach (int vk in heldCheck)
                if ((GetAsyncKeyState(vk) & 0x8000) != 0)
                    return Fail("Release any held modifier or shortcut keys, then click again.", 12);

            if (mode == "--check") return 0;

            Input[] downs = new Input[keys.Length];
            Input[] ups = new Input[keys.Length];
            for (int i = 0; i < keys.Length; i++)
            {
                downs[i] = Key(keys[i], false);
                ups[i] = Key(keys[keys.Length - 1 - i], true);
            }

            if (GetForegroundWindow() != window) return Fail("LearnHarness lost focus. Try again.", 12);
            bool sentDown = false;
            try
            {
                if (SendInput((uint)downs.Length, downs, size) != downs.Length)
                    return Fail("Windows did not deliver the Wispr shortcut.");
                sentDown = true;
                Thread.Sleep(20);
            }
            finally
            {
                if (sentDown)
                    SendInput((uint)ups.Length, ups, size);
            }
            return 0;
        }
        catch (Exception)
        {
            return Fail("Could not verify the active Windows application.");
        }
    }
}
