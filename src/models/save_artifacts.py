"""Rebuild production artifacts using their canonical trainers."""

from src.models.train_ranker_model import train_and_evaluate as train_race
from src.models.train_sector_model import train_and_evaluate as train_sectors
from src.models.train_tyre_upgraded import train_and_evaluate as train_tyres


if __name__ == "__main__":
    train_race()
    train_tyres()
    train_sectors()
