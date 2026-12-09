use sea_orm::entity::prelude::*;

#[derive(Clone, Debug, PartialEq, DeriveEntityModel, serde::Serialize)]
#[sea_orm(table_name = "sessions")]
#[serde(rename_all = "camelCase")]
pub struct Model {
    #[sea_orm(primary_key)]
    pub id: i64,
    pub uid: String,
    pub project_id: Option<i64>,
    pub src: Option<String>,
    pub title: Option<String>,
    pub custom_title: Option<String>,
    pub alias: Option<String>,
    pub created_at: Option<String>,
    pub last_timestamp: Option<String>,
    pub favorited_at: i64,
    pub is_open: bool,
    pub activity: String,
    pub activity_updated_at: i64,
    pub source_synced_at: i64,
    pub source_mtime: Option<i64>,
    pub source_size: Option<i64>,
    pub data: Json,
}
#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {}
impl ActiveModelBehavior for ActiveModel {}
