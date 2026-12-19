#!/bin/sh
# Expose the lowercase `fksvn` command next to the bundled /usr/bin/fkSVN binary.
if [ -x /usr/bin/fkSVN ] && [ ! -e /usr/bin/fksvn ]; then
  ln -s /usr/bin/fkSVN /usr/bin/fksvn
fi
exit 0
