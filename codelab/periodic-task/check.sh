#!/bin/sh
# Build control_loop, copy it to a QNX target and run it there.
#
# Usage:   ./check.sh USER@TARGET PERIOD_MS WORK_MS CYCLES [MAX_MISSES]
# Example: ./check.sh root@192.168.1.50 100 20 50
#
# Exit code: 0 = deadlines met, 1 = too many misses, 2 = control_loop error,
#            3 = setup, build or copy failed (so it never looks like a miss).
if [ $# -lt 4 ]; then
    echo "usage: ./check.sh USER@TARGET PERIOD_MS WORK_MS CYCLES [MAX_MISSES]" >&2
    exit 3
fi
target=$1
shift

# Ask the target which CPU it has, and build for that.
case "$(ssh "$target" 'uname -p')" in
    x86_64*)  arch=x86_64 ;;
    aarch64*) arch=aarch64le ;;
    *) echo "could not reach $target, or unknown CPU" >&2; exit 3 ;;
esac

qcc "-Vgcc_nto$arch" -Wall -O2 -o control_loop control_loop.c || exit 3
scp control_loop "$target:/tmp/control_loop" || exit 3
ssh "$target" 'chmod +x /tmp/control_loop' || exit 3

ssh "$target" "/tmp/control_loop $*"
status=$?
[ $status -eq 255 ] && exit 3   # 255 is ssh itself failing
exit $status
