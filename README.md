# Backtest data

Written by the "Backtest log" GitHub Action every 30 minutes and read by the screener's Backtest panel. This branch is
rewritten as a single commit on each run, so it holds only the latest 30 days and has no history.

- `records/YYYY-MM-DD-<mode>.jsonl.gz`: what the screener recommended (picks, top 50, a sample of excluded items)
- `results/YYYY-MM-DD-<mode>.jsonl.gz`: each record evaluated at 4h, 8h and 12h against the prices that followed
- `index.json`: list of files and the last run's summary
- `cache/`: price blocks the Action keeps between runs
