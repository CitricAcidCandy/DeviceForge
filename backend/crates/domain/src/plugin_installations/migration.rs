use super::*;

#[derive(Clone, Debug, Serialize, Deserialize, schemars::JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct MigrationPlanRequest {
    pub source: InstallSource,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, schemars::JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum MigrationSourceKind {
    Installation,
    Component,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, schemars::JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct MigrationSource {
    pub kind: MigrationSourceKind,
    pub id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub component_kind: Option<PackageKind>,
    pub revision: String,
    pub enabled: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, schemars::JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct MigrationConfiguration {
    pub id: String,
    pub kind: PackageKind,
    #[serde(deserialize_with = "required_revision")]
    #[schemars(required, extend("type" = ["string", "null"]))]
    pub revision: Option<String>,
}

fn required_revision<'de, Deserializer: serde::Deserializer<'de>>(
    deserializer: Deserializer,
) -> std::result::Result<Option<String>, Deserializer::Error> {
    Option::<String>::deserialize(deserializer)
}

#[derive(Clone, Debug, Serialize, Deserialize, schemars::JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct MigrationPlan {
    pub source: InstallSource,
    pub id: String,
    pub version: String,
    pub revision: String,
    pub sources: Vec<MigrationSource>,
    pub configurations: Vec<MigrationConfiguration>,
    pub enabled: bool,
    pub plan_digest: String,
    pub issues: Vec<PlanIssue>,
}

#[derive(Clone, Debug, Serialize, Deserialize, schemars::JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct MigrationRequest {
    pub plan: MigrationPlan,
    pub confirmed: bool,
}
