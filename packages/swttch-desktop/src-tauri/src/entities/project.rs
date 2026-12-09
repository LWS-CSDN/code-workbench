use sea_orm::entity::prelude::*;

#[derive(Clone, Debug, PartialEq, DeriveEntityModel, serde::Serialize)]
#[sea_orm(table_name = "projects")]
#[serde(rename_all = "camelCase")]
pub struct Model {
    #[sea_orm(primary_key)]
    pub id: i64,
    pub project_id: Option<i64>,
    pub sessions_expanded: bool,
    pub sort_order: i64,
    pub path: String,
    pub opened_at: i64,
    pub session_count: i64,
    pub created_at: super::number::Number,
    pub last_modified: super::number::Number,
    pub favorited_at: i64,
    pub hidden_at: i64,
    pub alias: Option<String>,
    pub description: Option<String>,
    pub data: Json,
}
#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {}
impl ActiveModelBehavior for ActiveModel {}
