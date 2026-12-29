PS5_PAYLOAD_SDK ?= /opt/ps5-payload-sdk

include $(PS5_PAYLOAD_SDK)/toolchain/prospero.mk

BIN := diamonds-capability-inspector.elf
CFLAGS += -Os -Wall -Wextra -fno-builtin
LDADD := -lkernel

all: $(BIN)

$(BIN): main.c
	$(CC) $(CFLAGS) -o $@ $< $(LDADD)

clean:
	rm -f $(BIN)
