#!/usr/bin/env python3
"""Launch Claude with terminal horizontal-wheel events enabled for file-diff."""

import fcntl
import os
import pty
import re
import select
import signal
import sys
import termios


HORIZONTAL_WHEEL = re.compile(rb'\x1b\[<(66|67);(\d+;\d+)M')
PARTIAL_MOUSE = re.compile(rb'\x1b(?:\[(?:<[0-9;]*)?)?\Z')


def read_input(fd):
    data = os.read(fd, 4096)
    while data and PARTIAL_MOUSE.search(data) and select.select([fd], [], [], 0.02)[0]:
        rest = os.read(fd, 4096)
        if not rest:
            break
        data += rest
    return HORIZONTAL_WHEEL.sub(pointer_event, data)


def pointer_event(match):
    # Send a move with no button down; synthetic right clicks can paste in Claude.
    # Ctrl+Alt marks a horizontal tick, with Shift added for the right direction.
    motion = b'59' if match[1] == b'66' else b'63'
    column, row = match[2].split(b';')
    # A stationary trackpad gesture repeats the same cell. Reset the motion
    # position first so Claude dispatches every tick at the original cell.
    adjacent = str(int(column) + (1 if column == b'1' else -1)).encode()
    return b'\x1b[<35;' + adjacent + b';' + row + b'M' + b'\x1b[<' + motion + b';' + match[2] + b'M'


def main():
    if not sys.stdin.isatty() or not sys.stdout.isatty():
        sys.exit('请在交互式终端中运行此命令。')
    master = None

    def resize(_signal=None, _frame=None):
        if master is not None:
            size = fcntl.ioctl(sys.stdin.fileno(), termios.TIOCGWINSZ, b'\0' * 8)
            fcntl.ioctl(master, termios.TIOCSWINSZ, size)

    def read_output(fd):
        nonlocal master
        if master is None:
            master = fd
            resize()
        return os.read(fd, 4096)

    signal.signal(signal.SIGWINCH, resize)
    os.environ['FILE_DIFF_TRACKPAD'] = '1'
    status = pty.spawn(['claude', *sys.argv[1:]], master_read=read_output, stdin_read=read_input)
    return os.waitstatus_to_exitcode(status)


if __name__ == '__main__':
    sys.exit(main())
