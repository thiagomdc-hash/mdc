"""Formatos de entrada do Planner."""
from __future__ import annotations

import re
from datetime import date
from typing import Annotated, Literal, Optional

from pydantic import AfterValidator, BeforeValidator, BaseModel, Field, StringConstraints, model_validator

# sugeridas às categorias novas; a pessoa pode escolher qualquer outra
PLAN_COLORS = ("#7a5577", "#2f7480", "#73753a", "#a3557a", "#6a63a0", "#7d5f48", "#4a4a46")
MIN_YEAR, MAX_YEAR = 1970, 2100


def _iso(value: str) -> str:
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", value):
        raise ValueError("Use uma data no formato AAAA-MM-DD.")
    try:
        year = date.fromisoformat(value).year
    except ValueError:
        raise ValueError("Essa data não existe.") from None
    if not MIN_YEAR <= year <= MAX_YEAR:
        raise ValueError(f"Use uma data entre {MIN_YEAR} e {MAX_YEAR}.")
    return value


IsoDate = Annotated[str, AfterValidator(_iso)]
Year = Annotated[int, Field(ge=MIN_YEAR, le=MAX_YEAR)]
Title = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=60)]
Note = Annotated[str, StringConstraints(strip_whitespace=True, max_length=300)]
LongNote = Annotated[str, StringConstraints(strip_whitespace=True, max_length=2000)]
Task = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
Color = Annotated[str, StringConstraints(pattern=r"^#[0-9a-f]{6}$", to_lower=True)]
EventStatus = Literal["tbd", "ok", "cancelled", "unsure"]
# "partial" saiu na 1.7.26: ainda chega de backup antigo e de tela que não se atualizou, e vale Andamento
PlanStatus = Annotated[Literal["todo", "doing", "stopped", "done"], BeforeValidator(lambda v: "doing" if v == "partial" else v)]
Position = Annotated[int, Field(ge=0, le=10_000)]


class Period(BaseModel):
    start: IsoDate
    end: IsoDate

    @model_validator(mode="after")
    def _order(self):
        if self.end < self.start:
            raise ValueError("A data final não pode ser antes da inicial.")
        return self


class Deadline(BaseModel):
    """Prazo opcional: as duas datas ou nenhuma; só uma preenchida vale para as duas."""
    start: Optional[IsoDate] = None
    end: Optional[IsoDate] = None

    @model_validator(mode="after")
    def _both(self):
        self.start, self.end = self.start or self.end, self.end or self.start
        if self.start and self.end < self.start:
            raise ValueError("A data final não pode ser antes da inicial.")
        return self


class SettingsIn(BaseModel):
    first_month: int = Field(1, ge=1, le=12)
    week_start: Literal[0, 1] = 0


class TypeIn(BaseModel):
    name: Name
    color: Color
    pause_routines: Optional[bool] = None  # quem não envia mantém; num tipo novo, vale o nome (Férias, Viagem)
    event_ids: list[int] = Field(default_factory=list, max_length=5000)  # datas que voltam a usar o tipo ao desfazer


class EventIn(Period):
    title: Title
    note: Note = ""
    type_id: Optional[int] = None
    status: EventStatus = "tbd"
    no_target: Optional[bool] = None  # folga no Ponto; quem não envia mantém o que está gravado
    yearly: Optional[bool] = None  # repete todo ano, a partir de `start`; quem não envia mantém


class WorkPeriodIn(Period):
    name: Name


class Check(BaseModel):
    text: Task
    done: bool = False


class SubitemIn(Deadline):
    title: Title
    done: bool = False
    # quem não envia (arrastar o prazo, marcar na lista, app antigo no aparelho) mantém o que está gravado
    note: Optional[LongNote] = None
    checks: Optional[list[Check]] = Field(None, max_length=100)
    position: Optional[Position] = None


class ItemIn(Deadline):
    title: Title
    note: Note = ""
    status: PlanStatus = "todo"
    personal: Optional[bool] = None  # trabalho ou pessoal, no Ponto; quem não envia segue o último item da categoria
    position: Optional[Position] = None
    subitems: list[SubitemIn] = Field(default_factory=list, max_length=200)

    @model_validator(mode="after")
    def _subitems_inside(self):
        for s in self.subitems:
            check_inside(s.title, s.start, s.end, self.start, self.end)
        return self


class ItemPatch(Deadline):
    title: Title
    note: Note = ""
    status: PlanStatus = "todo"
    personal: Optional[bool] = None  # quem não envia mantém o que está gravado
    plan_id: Optional[int] = None
    position: Optional[Position] = None
    shift_subitems: bool = False


class PlanIn(BaseModel):
    year: Year
    name: Name
    color: Optional[Color] = None
    personal: bool = False  # arquivos da 1.7.5 e 1.7.6: vale para os itens que não dizem
    position: Optional[Position] = None
    items: list[ItemIn] = Field(default_factory=list, max_length=500)


class PlanPatch(BaseModel):
    name: Name
    color: Optional[Color] = None


class CalendarIn(BaseModel):
    url: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2000)]


def _time(value: str) -> str:
    if not re.fullmatch(r"([01]\d|2[0-3]):[0-5]\d", value):
        raise ValueError("Use um horário no formato HH:MM.")
    return value


def _monday(value: str) -> str:
    if date.fromisoformat(_iso(value)).weekday():
        raise ValueError("A semana começa na segunda-feira.")
    return value


Time = Annotated[str, AfterValidator(_time)]
Monday = Annotated[str, AfterValidator(_monday)]


class RoutineIn(BaseModel):
    name: Name
    color: Color
    goal: int = Field(ge=1, le=7)  # vezes por semana
    minutes: int = Field(60, ge=10, le=240)
    prefer: Literal["any", "morning", "lunch", "evening"] = "any"
    paused: bool = False


class AppointmentIn(BaseModel):
    title: Title
    place: Annotated[str, StringConstraints(strip_whitespace=True, max_length=120)] = ""
    date: IsoDate
    start: Time
    end: Time  # 00:00 = meia-noite

    @model_validator(mode="after")
    def _order(self):
        if self.end != "00:00" and self.end <= self.start:
            raise ValueError("O fim precisa ser depois do início.")
        return self


class MarkIn(BaseModel):
    start: Optional[Time] = None
    minutes: Optional[int] = Field(None, ge=1, le=1440)


class MakeupIn(BaseModel):
    week: Monday
    accept: Optional[bool] = None


class TransferGoal(BaseModel):
    week: Monday
    goal: int = Field(ge=0, le=7)


class TransferMark(BaseModel):
    date: IsoDate
    start: Optional[Time] = None
    minutes: int = Field(ge=1, le=1440)


class TransferMakeup(BaseModel):
    week: Monday
    accepted: bool


class TransferRoutine(RoutineIn):
    since: IsoDate
    goals: list[TransferGoal] = Field(default_factory=list, max_length=5000)
    marks: list[TransferMark] = Field(default_factory=list, max_length=20000)
    makeups: list[TransferMakeup] = Field(default_factory=list, max_length=5000)


class CarryIn(BaseModel):
    year: Year


class TransferType(BaseModel):
    name: Name
    color: Color
    pause_routines: Optional[bool] = None


class TransferEvent(Period):
    title: Title
    note: Note = ""
    type: Optional[Name] = None
    status: EventStatus = "tbd"
    no_target: bool = False
    yearly: bool = False


class Transfer(BaseModel):
    version: Literal[1]
    settings: SettingsIn = Field(default_factory=SettingsIn)
    types: list[TransferType] = Field(default_factory=list, max_length=200)
    events: list[TransferEvent] = Field(default_factory=list, max_length=5000)
    work_periods: list[WorkPeriodIn] = Field(default_factory=list, max_length=500)
    plans: list[PlanIn] = Field(default_factory=list, max_length=1000)
    routines: list[TransferRoutine] = Field(default_factory=list, max_length=30)
    appointments: list[AppointmentIn] = Field(default_factory=list, max_length=5000)


def check_inside(title: str, start: Optional[str], end: Optional[str],
                 item_start: Optional[str], item_end: Optional[str]) -> None:
    """Subitem com prazo só cabe dentro do prazo do item."""
    if start and not (item_start and item_start <= start and end <= item_end):
        raise ValueError(f"O subitem “{title}” ficaria fora deste prazo.")
