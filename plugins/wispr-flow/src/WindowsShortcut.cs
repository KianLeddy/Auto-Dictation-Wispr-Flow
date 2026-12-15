using System;
using System.Diagnostics;
using System.Runtime.InteropServices;

// Builds with the Windows .NET Framework C# compiler. Invoked once per click.
internal static class WindowsShortcut
{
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

    private static Input Key(ushort vk, bool release)
    {
        Input input = new Input();
        input.Type = 1;
        input.Data.Keyboard.Key = vk;
        input.Data.Keyboard.Scan = (ushort)MapVirtualKey(vk, 0);
        input.Data.Keyboard.Flags = (release ? 2u : 0u) | (vk == 0x5B ? 1u : 0u);
        return input;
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
            bool checkOnly = args.Length == 1 && args[0] == "--check";
            if (!checkOnly && (args.Length != 1 || args[0] != "--toggle"))
                return Fail("Use --check to verify readiness or --toggle to operate Wispr.");

            if (Process.GetProcessesByName("Wispr Flow").Length == 0)
                return Fail("Open Wispr Flow for Windows, then try again.");

            uint pid;
            IntPtr window = GetForegroundWindow();
            GetWindowThreadProcessId(window, out pid);
            if (pid == 0 || !String.Equals(Process.GetProcessById((int)pid).ProcessName, "LearnHarness", StringComparison.OrdinalIgnoreCase))
                return Fail("Focus the LearnHarness window, then try again.", 12);

            // Do not release a key the user is physically holding.
            foreach (int vk in new int[] { 0x10, 0x11, 0x12, 0x5B, 0x5C, 0x20 })
                if ((GetAsyncKeyState(vk) & 0x8000) != 0)
                    return Fail("Release the modifier keys and space bar, then click again.", 12);

            if (checkOnly) return 0;
            Input[] chord = { Key(0xA2, false), Key(0x5B, false), Key(0x20, false),
                              Key(0x20, true), Key(0x5B, true), Key(0xA2, true) };
            if (GetForegroundWindow() != window) return Fail("LearnHarness lost focus. Try again.", 12);
            if (SendInput((uint)chord.Length, chord, size) != chord.Length)
                return Fail("Windows did not deliver the Wispr shortcut.");
            return 0;
        }
        catch (Exception)
        {
            return Fail("Could not verify the active Windows application.");
        }
    }
}
