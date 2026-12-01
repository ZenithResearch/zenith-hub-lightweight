"""Kernel-backed lease for one private Hub receiver operation; no stale-file deletion."""
import errno
import fcntl
import json
import os
from pathlib import Path
import stat
import sys


def emit(state):
    print(json.dumps({"state": state}), flush=True)


def main():
    os.umask(0o077)
    directory = Path(sys.argv[1])
    if not directory.is_absolute() or directory.resolve() != directory:
        raise ValueError("unsafe")
    for parent in [directory, *directory.parents]:
        info = parent.lstat()
        if not stat.S_ISDIR(info.st_mode) or parent.is_symlink():
            raise ValueError("unsafe")
        if parent == directory and (info.st_uid != os.getuid() or info.st_mode & 0o077):
            raise ValueError("unsafe")
    target = directory / "receiver-operations.lock"
    descriptor = os.open(target, os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW | os.O_CLOEXEC, 0o600)
    try:
        info, current = os.fstat(descriptor), target.lstat()
        if (not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid()
                or info.st_mode & 0o077 or info.st_nlink != 1
                or (info.st_dev, info.st_ino) != (current.st_dev, current.st_ino)):
            raise ValueError("unsafe")
        try:
            fcntl.flock(descriptor, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError as error:
            if error.errno in {errno.EACCES, errno.EAGAIN}:
                emit("busy")
                return 2
            raise
        emit("ready")
        # Holding stdin open keeps the lease. Parent exit closes the pipe even on SIGKILL.
        # Any non-EOF input is a protocol error, not a signing or command channel.
        if sys.stdin.buffer.read(1):
            return 3
        return 0
    finally:
        os.close(descriptor)


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception:
        emit("unsafe")
        sys.exit(1)
