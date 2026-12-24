use super::{Store, StoreError};
use rusqlite::{Connection, TransactionBehavior, params};
use serde::{Deserialize, Serialize};

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "snake_case", deny_unknown_fields)]
pub(crate) enum Request {
    List {},
    Grant {
        fingerprint: String,
        plugin_id: String,
        config_ids: Vec<String>,
    },
    Revoke {
        fingerprint: String,
    },
}

#[derive(Serialize)]
pub(crate) struct Grant {
    fingerprint: String,
    plugin_id: String,
    config_ids: Vec<String>,
}

pub(crate) struct Scope {
    pub lan: bool,
    pub fingerprint: String,
    pub plugin_id: String,
}

impl Scope {
    // Must run under the same write lock as the revision and blob insertion.
    pub fn check(&self, db: &Connection, id: &str) -> Result<(), StoreError> {
        let allowed: bool = db.query_row(
            "SELECT EXISTS(SELECT 1 FROM shared_config_grants
             WHERE fingerprint=?1 AND plugin_id=?2 AND config_id=?3)",
            params![self.fingerprint, self.plugin_id, id],
            |row| row.get(0),
        )?;
        if self.lan {
            let registered: bool = db.query_row(
                "SELECT EXISTS(SELECT 1 FROM shared_config_workstations WHERE fingerprint=?1)
                 AND NOT EXISTS(SELECT 1 FROM shared_config_grants WHERE config_id=?2)
                 AND NOT EXISTS(SELECT 1 FROM market_entries WHERE id=?2 AND
                    (json_extract(payload,'$.details.plugin_id') IS NOT ?3 OR
                     json_extract(payload,'$.details.lan') IS NOT 1))",
                params![self.fingerprint, id, self.plugin_id],
                |row| row.get(0),
            )?;
            return if registered {
                Ok(())
            } else {
                Err(StoreError::Protected)
            };
        }
        if !allowed {
            return Err(StoreError::Protected);
        }
        Ok(())
    }
}

impl Store {
    pub(crate) fn workstation(&self, action: &str, fingerprint: &str) -> Result<bool, StoreError> {
        let db = self.connection.lock().map_err(|_| StoreError::Conflict)?;
        match action {
            "enable" => {
                db.execute(
                    "INSERT OR IGNORE INTO shared_config_workstations VALUES (?1)",
                    [fingerprint],
                )?;
            }
            "disable" => {
                db.execute(
                    "DELETE FROM shared_config_workstations WHERE fingerprint=?1",
                    [fingerprint],
                )?;
            }
            _ => {}
        }
        Ok(db.query_row(
            "SELECT EXISTS(SELECT 1 FROM shared_config_workstations WHERE fingerprint=?1)",
            [fingerprint],
            |row| row.get(0),
        )?)
    }
    pub(crate) fn manage_grants(&self, request: Request) -> Result<Vec<Grant>, StoreError> {
        let mut db = self.connection.lock().map_err(|_| StoreError::Conflict)?;
        let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
        match request {
            Request::List {} => {}
            Request::Revoke { fingerprint } => {
                tx.execute(
                    "DELETE FROM shared_config_grants WHERE fingerprint=?1",
                    [fingerprint],
                )?;
            }
            Request::Grant {
                fingerprint,
                plugin_id,
                config_ids,
            } => {
                if tx.query_row(
                    "SELECT EXISTS(SELECT 1 FROM shared_config_grants
                    WHERE fingerprint=?1 AND plugin_id<>?2)",
                    params![fingerprint, plugin_id],
                    |r| r.get::<_, bool>(0),
                )? {
                    return Err(StoreError::Conflict);
                }
                tx.execute(
                    "DELETE FROM shared_config_grants WHERE fingerprint=?1",
                    [&fingerprint],
                )?;
                for id in config_ids {
                    // Published ownership survives revocation, including after a legacy update.
                    let conflict: bool = tx.query_row(
                        "SELECT EXISTS(SELECT 1 FROM shared_config_grants
                            WHERE config_id=?1 AND plugin_id<>?2
                         UNION ALL SELECT 1 FROM market_entries WHERE id=?1
                            AND json_extract(payload,'$.details.plugin_id')<>?2)",
                        params![id, plugin_id],
                        |row| row.get(0),
                    )?;
                    if conflict {
                        return Err(StoreError::Conflict);
                    }
                    tx.execute(
                        "INSERT INTO shared_config_grants(fingerprint,plugin_id,config_id)
                        VALUES (?1,?2,?3)",
                        params![fingerprint, plugin_id, id],
                    )?;
                }
            }
        }
        let mut grants: Vec<Grant> = Vec::new();
        {
            let mut stmt = tx.prepare(
                "SELECT fingerprint,plugin_id,config_id FROM shared_config_grants
                ORDER BY fingerprint,config_id",
            )?;
            let mut rows = stmt.query([])?;
            while let Some(row) = rows.next()? {
                let fingerprint: String = row.get(0)?;
                if grants.last().is_none_or(|g| g.fingerprint != fingerprint) {
                    grants.push(Grant {
                        fingerprint,
                        plugin_id: row.get(1)?,
                        config_ids: vec![],
                    });
                }
                grants.last_mut().unwrap().config_ids.push(row.get(2)?);
            }
        }
        tx.commit()?;
        Ok(grants)
    }
}
