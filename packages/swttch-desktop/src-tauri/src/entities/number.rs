use sea_orm::{
    sea_query::{ArrayType, ColumnType, Nullable, Value, ValueType, ValueTypeErr},
    ColIdx, QueryResult, TryGetError, TryGetable,
};
/// SQLite's dynamic numeric storage must preserve both integer and fractional legacy timestamps.
#[derive(Clone, Copy, Debug, PartialEq, serde::Serialize)]
#[serde(transparent)]
pub struct Number(pub f64);
impl Number {
    pub fn total_cmp(&self, other: &Self) -> std::cmp::Ordering {
        self.0.total_cmp(&other.0)
    }
}
impl From<f64> for Number {
    fn from(value: f64) -> Self {
        Self(value)
    }
}
impl From<Number> for Value {
    fn from(value: Number) -> Self {
        Value::Double(Some(value.0))
    }
}
impl Nullable for Number {
    fn null() -> Value {
        Value::Double(None)
    }
}
impl ValueType for Number {
    fn try_from(value: Value) -> Result<Self, ValueTypeErr> {
        match value {
            Value::Double(Some(value)) => Ok(Self(value)),
            Value::BigInt(Some(value)) => Ok(Self(value as f64)),
            Value::Int(Some(value)) => Ok(Self(value as f64)),
            _ => Err(ValueTypeErr),
        }
    }
    fn type_name() -> String {
        "Number".into()
    }
    fn array_type() -> ArrayType {
        ArrayType::Double
    }
    fn column_type() -> ColumnType {
        ColumnType::Double
    }
}
impl TryGetable for Number {
    fn try_get_by<I: ColIdx>(result: &QueryResult, index: I) -> Result<Self, TryGetError> {
        match f64::try_get_by(result, index) {
            Ok(value) => Ok(Self(value)),
            Err(_) => i64::try_get_by(result, index).map(|value| Self(value as f64)),
        }
    }
}
