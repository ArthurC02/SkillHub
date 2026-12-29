from pathlib import Path
import sys


def sent(server, batches):
    return f"prom_testutil.ToFloat64(h.metrics.sent.WithLabelValues({server}.URL)) == {batches}"


def wait_for(*conditions):
    return (
        "\trequire.Eventually(t, func() bool {\n\t\treturn "
        + " &&\n\t\t\t".join(conditions)
        + "\n\t}, time.Second*2, time.Millisecond*10)\n"
    )


FINAL_BATCH_DELIVERED = {
    "TestHandlerSendAll": wait_for(sent("server1", "DefaultMaxBatchSize*3")),
    "TestHandlerSendAllRemapPerAm": wait_for(
        sent("server1", "DefaultMaxBatchSize*2"),
        sent("server2", "DefaultMaxBatchSize/2*3"),
    ),
}

source = Path(sys.argv[1]) / "notifier/manager_test.go"
text = source.read_text()
ending = "\tcheckNoErr()\n}\n"
for test, wait in FINAL_BATCH_DELIVERED.items():
    header = f"func {test}(t *testing.T) {{\n"
    assert text.count(header) == 1, test
    start = text.index(header)
    end = text.index("\n}\n", start) + len("\n}\n")
    assert text[start:end].endswith(ending), test
    text = text[: end - len(ending)] + wait + ending + text[end:]
source.write_text(text)
