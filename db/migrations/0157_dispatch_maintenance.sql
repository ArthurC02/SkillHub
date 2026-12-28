ALTER TABLE dispatch_halts DROP CONSTRAINT dispatch_halts_source_check;
ALTER TABLE dispatch_halts ADD CONSTRAINT dispatch_halts_source_check
    CHECK (source IN ('p1_incident', 'orphan_threshold', 'maintenance'));
ALTER TABLE dispatch_halts ADD CONSTRAINT dispatch_halts_maintenance_names_a_provider
    CHECK (source <> 'maintenance' OR provider <> '');

DROP INDEX dispatch_halts_active_target_idx;
CREATE UNIQUE INDEX dispatch_halts_active_target_idx
    ON dispatch_halts (provider, (source = 'maintenance')) WHERE lifted_at IS NULL;

COMMENT ON TABLE dispatch_halts IS
    'Active rows stop new Runs being dispatched. provider = '''' is the whole pool. A provider can hold two at once: a halt (p1_incident or orphan_threshold, which take each other over) and a maintenance, each lifted on its own.';
COMMENT ON COLUMN dispatch_halts.source IS
    'What stopped dispatch: p1_incident is a halt an operator declared, orphan_threshold is one raised automatically because too many provider runs had no matching platform run, maintenance is an operator emptying one provider before taking its node away; only p1_incident stops cleanup.';
