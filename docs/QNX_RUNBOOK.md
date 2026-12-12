# QNX 8.0 runbook: VirtualBox VM on Windows → run ChronosRT on QNX

**Status (2026-12-07):** steps 0–8 have been **executed and verified** on this machine, last with agent 0.3.1 (`suite -Tag v4`). VirtualBox 7.2.22 was installed by the user, and the VM is running QNX 8.0.0 at 192.168.56.101. The evidence is in `runs/` (see `runs/README.md`). Nothing may be reported as executed until its output has been captured in `runs/`.

> **SSH note (verified):** QNX 8.0's sshd offers only `aes*-ctr` ciphers. With the default MAC, Windows OpenSSH 9.5 fails with `Corrupted MAC on input`. `scripts\qnx-vm.ps1` therefore pins `-c aes128-ctr -o MACs=hmac-sha2-256`. Use the same options for a manual `ssh`/`scp`.
>
> **Hypervisor note (verified):** with Hyper-V/Memory Integrity enabled (they were left unchanged), VirtualBox runs on Hyper-V via NEM (`VT-x is not available`, so it falls back to NEM). QNX boots and runs fine. Timer wake-ups, however, show stalls of 30–50 ms, so VM numbers are for relative comparison only.

All commands run from the repository root in Windows PowerShell. `scripts\qnx-vm.ps1` wraps them, and the raw equivalents are shown alongside.

## Fast path

```powershell
.\scripts\qnx-vm.ps1 doctor          # read-only: SDP, qcc, VirtualBox, VM state, SSH, uv, node, key, agent hashes
.\scripts\qnx-vm.ps1 up               # boot the existing image
.\scripts\qnx-vm.ps1 build-agent
.\scripts\qnx-vm.ps1 deploy           # copies the agent and verifies its SHA256 on the target
.\scripts\qnx-vm.ps1 suite -Tag v5    # test_core on QNX, then baseline, baseline-repeat and candidate benches
.\scripts\qnx-vm.ps1 demo             # load runs\ into data\demo.db for the dashboard
```

`suite` stops before any benchmark if `test_core` fails on the target. `bench` refuses to run when
the binary hashed on the target differs from the local build. The steps below explain each part.

## 0. Prerequisites (verified)

- **QNX SDP 8.0:** installed at `%USERPROFILE%\qnx800`.
- **Compiler:** `qcc` is licensed and working.
- **mkqnximage:** supports `--type=vbox`. Per the installed doc, VirtualBox is a supported VM platform for a Windows host with an x86-64 guest.
- **Target packages:** everything `--type=vbox` needs is present, including `pci_hw-Intel_x86.so`, `devs-vtnet_pci.so`, `devb-eide` and `sshd`.
- **OpenSSH client:** `ssh`/`scp` 9.5p2 is available on Windows.

## 1. Install VirtualBox — NEEDS APPROVAL; the user runs the installer

**What to download:** `VirtualBox-7.2.22-175245-Win.exe`
- Size: about 170 MB (rounded, from the official directory listing).
- Source: https://download.virtualbox.org/virtualbox/7.2.22/
- No account is needed. The base package is GPLv3. The Extension Pack is not needed.

**Expected SHA256** (from the official `SHA256SUMS`):

```
afd0ff1656cbe04ed88ce619594ae021419d97cce89fa9bdc443e9a963f1713f
```

**Verify the hash, then install:**

```powershell
Get-FileHash .\VirtualBox-7.2.22-175245-Win.exe -Algorithm SHA256
```

Run the installer with defaults. It needs admin rights, so **you** click the UAC prompt. It installs into `C:\Program Files\Oracle\VirtualBox`, which is where mkqnximage looks. Accept the network-driver prompts, because the host-only adapter is required.

**After installing, check the network:**

```powershell
& "C:\Program Files\Oracle\VirtualBox\VBoxManage.exe" --version
& "C:\Program Files\Oracle\VirtualBox\VBoxManage.exe" list hostonlyifs
& "C:\Program Files\Oracle\VirtualBox\VBoxManage.exe" list dhcpservers
```

mkqnximage attaches NIC 1 to `VirtualBox Host-Only Ethernet Adapter` and expects **DHCP enabled** on it. If either is missing, add them in VirtualBox → Tools → Network.

**Hyper-V note:** this host runs VBS with Memory Integrity (HVCI) and WSL2, so the hypervisor is always active. VirtualBox will run **on top of Hyper-V**, using the Windows Hypervisor Platform.
- The VirtualBox manual warns of significant performance degradation in this mode, and recommends disabling Hyper-V.
- **We will not do that.** It would weaken a security control and break the protected WSL and Docker setups.
- So timing from this VM is "VM under Hyper-V". Use it only for relative and regression comparison, never as real-time evidence.

## 2. Project SSH key — NEEDS APPROVAL (creates a local access key)

```powershell
.\scripts\qnx-vm.ps1 keygen
# = ssh-keygen -t ed25519 -N "" -C chronosrt-qnx-vm -f vm\keys\chronos_ed25519
```

This key is used only to log in as root to the local VM; mkqnximage installs it via `--ssh-ident`. It lives in the git-ignored `vm\keys`.

`~/.ssh` is never touched. Host keys go to `vm\known_hosts`.

## 3. Build the QNX image (trial build verified without VirtualBox)

```powershell
.\scripts\qnx-vm.ps1 image
```

The raw equivalent:

```powershell
cmd /c "call %USERPROFILE%\qnx800\qnxsdp-env.bat && cd /d vm\qnx-vbox && mkqnximage --type=vbox --hostname=chronos-qnx --cpu=2 --ram=1G --ssh-ident=<repo>/vm/keys/chronos_ed25519.pub --noprompt"
```

**Trial result on 2026-12-06 (without `--ssh-ident`):**
- It took 22 s and generated the ifs, system and data partitions and the disk.
- Output: `disk-vbox` 149.9 MB, `ifs.bin` 10.5 MB, `procnto-smp-instr.sym` 11.8 MB, for **172 MB** in total.
- Kernel: `procnto-smp-instr`, the instrumented SMP kernel, which TraceEvent will need later.
- Only the final VirtualBox registration step failed, as expected: `Unable to run VBoxManage`.

**What the VirtualBox VM gets** (from `vbox_postbuild`): `--ostype Other_64`, PIIX3 chipset, NIC 1 host-only with virtio, an IDE disk, `--paravirtprovider kvm`, `--cpus 2` and `--memory 1024`.

## 4. Boot QNX

```powershell
.\scripts\qnx-vm.ps1 up       # mkqnximage --run=-h   (headless)
.\scripts\qnx-vm.ps1 ip       # mkqnximage --getip    (arp/ping based)
```

If `ip` fails:
- open the VM's console in the VirtualBox GUI and run `ifconfig`, then
- pass the address explicitly with `-Ip <addr>` on later commands.

## 5. Build the agent, then transfer it

```powershell
.\scripts\qnx-vm.ps1 build-agent   # make ARCH=x86_64 (qcc)
.\scripts\qnx-vm.ps1 deploy        # scp chronos-agent test_core -> root@<ip>:/data/chronosrt/
```

## 6. Execute on QNX: target info and unit tests

```powershell
.\scripts\qnx-vm.ps1 info   # uname -a, pidin info  -> runs\<stamp>-target-info.txt
.\scripts\qnx-vm.ps1 test   # /data/chronosrt/test_core -> runs\<stamp>-test_core-on-qnx.txt
```

## 7. Benchmarks (genuine output, labelled honestly)

```powershell
.\scripts\qnx-vm.ps1 bench -Label smoke     -AgentArgs '--engine=pulse --workload=cpu --param=20000 --period-us=1000 --iterations=200 --warmup=20'
.\scripts\qnx-vm.ps1 bench -Label baseline  -AgentArgs '--engine=pulse --workload=cpu --param=20000 --period-us=1000 --deadline-us=1000 --iterations=5000 --warmup=100 --priority=50'
.\scripts\qnx-vm.ps1 bench -Label candidate -AgentArgs '--engine=pulse --workload=cpu --param=40000 --period-us=1000 --deadline-us=1000 --iterations=5000 --warmup=100 --priority=50'
.\scripts\qnx-vm.ps1 bench -Label ipc       -AgentArgs '--engine=pulse --workload=ipc --param=100 --period-us=1000 --iterations=5000 --warmup=100 --priority=50'
```

**What `bench` does:**
- runs the agent **on QNX**, passing `--environment=vm`;
- fetches the JSONL file with `scp`;
- writes `runs\<stamp>-<label>.provenance.txt` with the exact agent command, its exit code, the target's `uname -a`, the file's SHA256, the host UTC time and the ChronosRT commit;
- hashes the agent binary locally and on the target (`openssl dgst -sha256`), and refuses to run if they differ;
- records the agent version and the build commit embedded in the binary;
- validates the file with `chronos validate` and checks it with `chronos verify`.

`-Environment hw` must be used **only** on physical hardware.

## 8. Analyse

```powershell
cd host\backend
uv run chronos summary ..\..\runs\<stamp>-baseline.jsonl
uv run chronos gate ..\..\runs\<stamp>-baseline.jsonl ..\..\runs\<stamp>-candidate.jsonl --aa ..\..\runs\<stamp>-baseline-repeat.jsonl
uv run chronos --db data\chronosrt.db ingest ..\..\runs\*.jsonl
```

## 9. Shut down

```powershell
.\scripts\qnx-vm.ps1 down
```

## Evidence rules

- `runs\` holds only files fetched from the QNX target by the steps above. Nothing in it is edited by hand.
- Every result is labelled `environment=vm` while it comes from VirtualBox.
- Timing from VMs (especially under Hyper-V) is used for relative comparison only. **No hard real-time claims.**
