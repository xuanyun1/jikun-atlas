set -e
trap 'printf "\nPROBE_EXIT=%s\n" "$?"' EXIT
[ "$(tr '\000' '\n' < /proc/__PID__/cmdline | head -n 1)" = com.tencent.dontstarve ] || exit 43
# Masked pointer read: od -t x8 relays the 16 hex digits, cut -c3- drops the
# top byte (MTE/TBI tag) as a string operation, and /system/bin/printf (toybox,
# 64-bit) converts hex to decimal. The shell's own arithmetic and builtin printf
# are 32-bit on some images (measured on MuMu Android 12 x86_64), so no
# arithmetic may touch pointer values here.
p() { h=$(od -An -t x8 -N8 -j "$1" /proc/__PID__/mem | tr -d ' \n' | cut -c3-); /system/bin/printf '%d' "0x$h"; }
i() { od -An -t u4 -N4 -j "$1" /proc/__PID__/mem | tr -d ' \n'; }
a() { expr "$1" + "$2"; }
need() { case "$1" in ''|0|*[!0-9]*) exit 42;; esac; }
app=$(p __STATICS__); need "$app"
data=$(p $(a "$app" 144)); need "$data"
level=$(p $(a "$data" 16)); need "$level"
info=$(p $(a "$level" 160)); need "$info"
bounds=$(p $(a "$info" 16)); need "$bounds"
count=$(p $(a "$info" 24)); need "$count"
width=$(p "$bounds"); height=$(p $(a "$bounds" 16)); need "$width"; need "$height"
[ "$width" -le 8192 ] && [ "$height" -le 8192 ] && [ "$count" -le 4000000 ] && [ "$count" -eq $((width*height)) ] || exit 42
leveltype=$(i $(a "$level" 44))
lm=$(p $(a "$app" 192)); need "$lm"
world=$(p $(a "$lm" 104)); need "$world"
manageroffset=16; [ "$leveltype" != 3 ] || manageroffset=40
manager=$(p $(a "$world" "$manageroffset")); need "$manager"
painter=$(p $(a "$manager" 32)); need "$painter"
loaded=$(od -An -t u1 -N1 -j $(a "$painter" 40) /proc/__PID__/mem | tr -d ' \n')
[ "$loaded" = 1 ] || exit 42
room=$(p $(a "$level" 48)); complex=$(p $(a "$level" 152)); mapid=$(i $(a "$level" 76))
iscave=$(od -An -t u1 -N1 -j $(a "$level" 104) /proc/__PID__/mem | tr -d ' \n')
[ "$iscave" = 0 ] || [ "$iscave" = 1 ] || exit 42
sandbox=$(i $(a "$level" 36))
playmodel=$(i $(a "$level" 24))
master=0; if [ "$sandbox" -gt 0 ] && [ "$playmodel" = 1 ]; then master=$(i $(a "$level" 60)); fi
difficulty=$(i $(a "$level" 88))
printf '%s ' "$app" "$data" "$level" "$info" "$bounds" "$count" "$width" "$height" "$world" "$room" "$complex" "$leveltype" "$mapid" "$iscave" "$sandbox" "$master" "$playmodel" "$difficulty"
