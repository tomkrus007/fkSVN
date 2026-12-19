#!/bin/sh
# Remove the `fksvn` link once the binary it points to is gone (skips upgrades).
if [ -L /usr/bin/fksvn ] && [ ! -e /usr/bin/fkSVN ]; then
  rm -f /usr/bin/fksvn
fi
exit 0
